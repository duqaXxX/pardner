import Foundation
import JavaScriptCore

/// `LinkHost` (`app/link/host.ts`) as the global `linkHost` of a link context, defined before its
/// script is evaluated.
enum LinkHostObject {
    static let name = "linkHost"

    static func install(_ host: ContextHost) {
        let values = Values(context: host.context!)
        let object = values.object([
            ("crypto", PrimitivesObject.make(values)),
            ("enclave", EnclaveObject.make(values, host)),
            ("disk", DiskObject.make(values, host)),
            ("port", port(values, host)),
        ])
        values.method(object, "dial") { [weak host] v, a in try DialObject.dial(v, a, host) }
        Clock.install(values, object, host)
        values.method(object, "onNetworkUp") { [weak host] v, a in
            let changed = try v.function(a[0])
            _ = try v.function(a[1]) // `unread`: the path monitor always gives a state
            let id = host?.live?.watchNetwork(changed) ?? 0
            return v.function { [weak host] v, _ in
                host?.live?.stopWatching(id)
                return v.undefined
            }
        }
        values.method(object, "log") { [weak host] v, a in
            let word = try v.string(a[0])
            if let host = host?.live, LinkLog.words.contains(word) { host.shell.seams.log(word) }
            return v.undefined
        }
        values.method(object, "errnoText") { v, a in
            _ = try v.double(a[0])
            return v.undefined // no Node system error exists here
        }
        host.context!.globalObject.setValue(object, forProperty: name)
    }

    private static func port(_ values: Values, _ host: ContextHost) -> JSValue {
        let port = values.object()
        values.method(port, "listen") { [weak host] v, a in
            let receive = try v.function(a[0])
            if let host = host?.live, !host.listen(receive) { throw HostFault("the port is listened to already") }
            return v.undefined
        }
        values.method(port, "post") { [weak host] v, a in
            let (text, beside) = (try v.string(a[0]), try v.carried(a[1]))
            host?.live?.post?(text, beside)
            return v.undefined
        }
        return port
    }
}

/// `monotonic` and `timer`, which both hosts have.
enum Clock {
    static func install(_ values: Values, _ object: JSValue, _ host: ContextHost) {
        values.method(object, "monotonic") { v, _ in
            var now = timespec()
            clock_gettime(CLOCK_MONOTONIC, &now) // counts the time asleep, as libuv's clock does
            return v.number(Double(now.tv_sec) * 1000 + Double(now.tv_nsec) / 1_000_000)
        }
        values.method(object, "timer") { [weak host] v, a in
            let (ms, fire) = (try v.double(a[0]), try v.function(a[1]))
            let id = host?.live?.timer(ms, fire) ?? 0
            return v.function { [weak host] v, _ in
                host?.live?.cancelTimer(id)
                return v.undefined
            }
        }
    }
}
