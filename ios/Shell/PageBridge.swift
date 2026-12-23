import WebKit

/// The page view joined to the main context (design M4). A request of the page goes to the router
/// with the view's id and the origin read off its frame; an event comes back through
/// `callAsyncJavaScript`; an end of the page's process ends the router's target, so that the page
/// loaded next registers as a new view. The owner holds it.
@MainActor
final class PageBridge {
    private let shell: Shell
    private(set) var page: PageView!
    /// The view's id as the router knows it: a new one for each process of the page.
    private(set) var view = 0

    private init(shell: Shell) {
        self.shell = shell
    }

    /// A locked view over the pages of `folder` whose documents start with `script`, `window.host`.
    /// The shell has been started.
    static func make(shell: Shell, folder: URL, policy: String, script: String, store: WKContentRuleListStore = .default(),
                     now: @escaping @MainActor () -> ContinuousClock.Instant = { .now }) async throws -> PageBridge {
        let bridge = PageBridge(shell: shell)
        bridge.page = try await PageView.make(folder: folder, policy: policy,
                                              script: PageScript(source: script, handler: PageRequests(bridge)), store: store, now: now)
        // The view holds these strongly (`PageView.processEnded`): the bridge is captured weakly.
        bridge.page.processEnded = { [weak bridge] in bridge?.ended() }
        // The main queue keeps the order of the events, which tasks of the main actor do not promise.
        shell.connectPage { [weak bridge] view, event, text in
            DispatchQueue.main.async { MainActor.assumeIsolated { bridge?.send(view, event, text) } }
        }
        bridge.opened()
        return bridge
    }

    /// The origin the router is given: the pages' one, for the main frame of that origin alone.
    static func origin(scheme: String, host: String, port: Int, mainFrame: Bool) -> String? {
        mainFrame && PageScheme.isOrigin(scheme: scheme, host: host, port: port) ? PageScheme.origin : nil
    }

    fileprivate func receive(_ message: WKScriptMessage, reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard message.webView === page.webView, let body = message.body as? [String: Any] else { return reply(nil, "refused: wrong shape") }
        let frame = message.frameInfo
        let origin = Self.origin(scheme: frame.securityOrigin.protocol, host: frame.securityOrigin.host,
                                 port: frame.securityOrigin.port, mainFrame: frame.isMainFrame)
        // The document's `load`, as `bridge.js` tells it: the main context's `did-finish-load`.
        if body["loaded"] as? Bool == true, origin != nil {
            shell.page(.loaded, view: view)
            return reply(nil, nil)
        }
        guard let channel = body["channel"] as? String, let args = body["args"] as? String
        else { return reply(nil, "refused: wrong shape") }
        shell.pageRequest(view: view, origin: origin, channel: channel, args: args) { answer in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    switch answer {
                    case .ok(let text): reply(text, nil)
                    case .refused(let why): reply(nil, why)
                    }
                }
            }
        }
    }

    private func opened() {
        view += 1
        shell.page(.opened, view: view)
    }

    private func ended() {
        shell.page(.gone, view: view)
        opened()
    }

    /// An event of a view that is gone is dropped: the page that follows is told the state again.
    private func send(_ to: Int, _ event: String, _ text: String) {
        guard to == view else { return }
        // A document that has no `window.host` yet loses the event, as a page of the Mac that has not loaded.
        page.webView.callAsyncJavaScript("window.hostEvent?.(event, text)", arguments: ["event": event, "text": text], in: nil, in: .page, completionHandler: nil)
    }
}

/// The handler of the page's requests. The web view holds its handlers strongly and the bridge holds
/// the view, so this one holds the bridge weakly.
private final class PageRequests: NSObject, WKScriptMessageHandlerWithReply {
    private weak var bridge: PageBridge?

    @MainActor init(_ bridge: PageBridge) {
        self.bridge = bridge
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard let bridge else { return replyHandler(nil, "refused: the app is not ready") }
        bridge.receive(message, reply: replyHandler)
    }
}
