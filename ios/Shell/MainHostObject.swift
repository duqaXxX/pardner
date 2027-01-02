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
        if let push = info.push { fields.append(("pushFolder", values.text(push.folder))) }
        let disk = DiskObject.make(values, host)
        let object = values.object([
            ("info", values.object(fields)),
            ("disk", values.object(["takeFolder", "read", "writeAtomic", "remove", "list", "removeTree"].map { ($0, disk.forProperty($0)) })),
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
        values.method(object, "onLeave") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.leaveListeners.append(listener)
            return v.undefined
        }
        values.method(object, "onReadable") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.readableListeners.append(listener)
            return v.undefined
        }
        values.method(object, "onNotifications") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.notificationListeners.append(listener)
            return v.undefined
        }
        values.method(object, "onTap") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.tapListeners.append(listener)
            return v.undefined
        }
        values.method(object, "onPresent") { [weak host] v, a in
            let listener = try v.function(a[0])
            host?.live?.presentListeners.append(listener)
            return v.undefined
        }
        host.context!.globalObject.setValue(object, forProperty: name)
    }

    /// `AppNotifications` of `app/main/host.ts`.
    static func notifications(_ permission: NotificationPermission, token: Data?, topic: String, _ values: Values) -> JSValue {
        switch permission {
        case .notAsked: return values.outcome("not-asked")
        case .refused: return values.outcome("refused")
        case .allowed:
            // The environment of `aps-environment` in the entitlements of the same build.
            #if DEBUG
            let environment = "sandbox"
            #else
            let environment = "production"
            #endif
            var fields = [("environment", values.text(environment)), ("topic", values.text(topic))]
            // A token whose array cannot be made is left out, which removes no registration.
            if let token, let bytes = try? values.bytes(token) { fields.append(("token", bytes)) }
            return values.outcome("allowed", fields)
        }
    }
}
