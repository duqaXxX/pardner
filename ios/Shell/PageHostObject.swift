import Foundation
import JavaScriptCore

/// The main context's answer to one request of the page: the codec's text, or the refusal's words.
enum PageAnswer: Sendable, Equatable {
    case ok(String)
    case refused(String)
}

/// What happens to a view of the page, as `PageHost.listen` names it.
enum PageChange: String, Sendable {
    case opened, loaded, gone
}

/// `page` of `MainHost` (`PageHost`) as `mainHost.page`: the main context listens to the page and
/// sends it events. Swift carries the codec's text, and the arrays beside it, and reads neither
/// (design M4).
enum PageHostObject {
    static func make(_ values: Values, _ host: ContextHost) -> JSValue {
        let page = values.object()
        values.method(page, "listen") { [weak host] v, a in
            let events = try v.record(a[0])
            host?.live?.pageEvents = events
            return v.undefined
        }
        values.method(page, "send") { [weak host] v, a in
            let (view, event, text) = (try v.count(a[0]), try v.string(a[1]), try v.string(a[2]))
            host?.live?.shell.sendToPage(view, event, text)
            return v.undefined
        }
        values.method(page, "renew") { [weak host] v, _ in
            host?.live?.shell.renewPage()
            return v.undefined
        }
        return page
    }
}

extension Shell {
    /// The context that listens to the page, on the contexts' thread.
    private func listener() -> (ContextHost, JSValue)? {
        for host in hosts {
            if let events = host.pageEvents { return (host, events) }
        }
        return nil
    }

    /// Tells the listener what happened to the view `view`, in turn with its requests.
    func page(_ change: PageChange, view: Int) {
        submit { [self] in
            guard let (main, events) = listener() else { return }
            main.enter { events.invokeMethod(change.rawValue, withArguments: [view]) }
        }
    }

    /// One request of the page, from the view `view` and a frame of `origin` (none for a frame that
    /// is not the main one of the pages' origin). `reply` is called once, on the contexts' thread.
    func pageRequest(view: Int, origin: String?, channel: String, args: String, beside: [Carried],
                     reply: @escaping @Sendable (PageAnswer) -> Void) {
        submit { [self] in
            guard let (main, events) = listener(), let context = main.context else { return reply(.refused("refused: the app is not ready")) }
            main.enter {
                let values = Values(context: context)
                var replied = false
                let answer = values.function { v, a in
                    let answer = try v.record(a[0])
                    let ok = try v.string(answer.forProperty("is")) == "ok"
                    let text = try v.string(answer.forProperty(ok ? "text" : "message"))
                    // A second answer would raise in WebKit: the first one is the request's.
                    if !replied { reply(ok ? .ok(text) : .refused(text)) }
                    replied = true
                    return v.undefined
                }
                let from = values.object([("view", values.number(Double(view))), ("origin", origin.map(values.text) ?? values.undefined)])
                events.invokeMethod("request", withArguments: [from, values.text(channel), values.text(args), answer, values.adopt(beside)])
            }
        }
    }
}
