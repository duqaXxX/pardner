import Foundation
import JavaScriptCore

/// `system` of `MainHost` as `mainHost.system`: the pasteboard, the browser, the share sheet and the
/// QR code scanner, which answer on a later turn.
enum SystemObject {
    static func make(_ values: Values, _ host: ContextHost) -> JSValue {
        let system = values.object()
        values.method(system, "writeText") { [weak host] v, a in
            let (text, done) = (try v.string(a[0]), try v.function(a[1]))
            if let host = host?.live {
                let backend = host.shell.seams.system
                host.ask(done) { answer in
                    DispatchQueue.main.async {
                        let ok = MainActor.assumeIsolated { backend.write(text) }
                        answer { [$0.bool(ok)] }
                    }
                }
            }
            return v.undefined
        }
        values.method(system, "openExternal") { [weak host] v, a in
            let (url, done) = (Links.checked(try v.string(a[0])), try v.function(a[1]))
            if let host = host?.live {
                let backend = host.shell.seams.system
                host.ask(done) { answer in
                    Task { @MainActor in
                        let ok = if let url { await backend.open(url) } else { false }
                        answer { [$0.bool(ok)] }
                    }
                }
            }
            return v.undefined
        }
        values.method(system, "checkedLink") { v, a in
            let link = Links.checked(try v.string(a[0]))
            return link.map { v.text($0.absoluteString) } ?? v.undefined
        }
        values.method(system, "share") { [weak host] v, a in
            let (text, done) = (try v.string(a[0]), try v.function(a[1]))
            if let host = host?.live {
                let backend = host.shell.seams.system
                host.ask(done) { answer in
                    Task { @MainActor in
                        await backend.share(text)
                        answer { _ in [] }
                    }
                }
            }
            return v.undefined
        }
        values.method(system, "scanCode") { [weak host] v, a in
            let done = try v.function(a[0])
            if let host = host?.live {
                let backend = host.shell.seams.system
                host.ask(done) { answer in
                    Task { @MainActor in
                        let scan = await backend.scanCode()
                        answer { [outcome(scan, $0)] }
                    }
                }
            }
            return v.undefined
        }
        return system
    }

    /// `Scanned` of `app/host-interface.ts`.
    private static func outcome(_ scan: Scan, _ values: Values) -> JSValue {
        switch scan {
        case .scanned(let text): values.outcome("scanned", [("text", values.text(text))])
        case .cancelled: values.outcome("cancelled")
        case .denied: values.outcome("denied")
        case .unavailable: values.outcome("unavailable")
        }
    }
}
