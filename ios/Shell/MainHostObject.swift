import Foundation
import JavaScriptCore

/// `MainHost` (`app/main/host.ts`) as the global `mainHost` of the main context.
enum MainHostObject {
    static let name = "mainHost"

    static func install(_ host: ContextHost) {
        let values = Values(context: host.context!)
        let info = host.shell.info
        var fields = [("data", values.text(info.data)), ("set", values.text(info.set)), ("version", values.text(info.version)), ("deviceName", values.text(info.deviceName))]
        if let build = info.build { fields.append(("build", values.text(build))) }
        if info.scans { fields.append(("scans", values.bool(true))) }
        let disk = DiskObject.make(values, host)
        let object = values.object([
            ("info", values.object(fields)),
            ("disk", values.object(["read", "writeAtomic", "remove", "list", "removeTree"].map { ($0, disk.forProperty($0)) })),
            ("page", PageHostObject.make(values, host)),
            ("system", SystemObject.make(values, host)),
        ])
        Clock.install(values, object, host)
        values.method(object, "forkLink") { [weak host] v, a in
            let events = try v.record(a[0])
            let handle = v.object()
            let fork = host?.live.map { LinkFork(main: $0, events: events) }
            v.method(handle, "post") { v, a in
                let (text, beside) = (try v.string(a[0]), try v.carried(a[1]))
                fork?.post(text, beside)
                return v.undefined
            }
            v.method(handle, "kill") { v, _ in
                fork?.kill()
                return v.undefined
            }
            return handle
        }
        values.method(object, "onReturn") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.returnListeners.append(listener)
            return v.undefined
        }
        values.method(object, "onReadable") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.readableListeners.append(listener)
            return v.undefined
        }
        host.context!.globalObject.setValue(object, forProperty: name)
    }
}
