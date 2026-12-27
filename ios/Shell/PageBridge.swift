import Observation
import WebKit

/// The page view joined to the main context (design M4). A request of the page goes to the router
/// with the view's id and the origin read off its frame; an event comes back through
/// `callAsyncJavaScript`; an end of the page's process ends the router's target, so that the page
/// loaded next registers as a new view. A request's large arrays come before it in pieces, joined
/// here. The owner holds it.
@MainActor
@Observable
final class PageBridge {
    private let shell: Shell
    private(set) var page: PageView!
    /// The view's id as the router knows it: a new one for each process of the page, and each new view.
    private(set) var view = 0

    /// The arrays of each hand-over under way, by the page's number for it, with how much of each is in.
    private var handOvers: [Int: [(bytes: Carried, filled: Int)]] = [:]
    /// The most that they may take: the page hands over one request at a time, and the files of one
    /// message are at most 256 MiB (`LIMITS.message`, `app/composer-rules.ts`).
    private static let mostHeld = 300 * 1_048_576

    private init(shell: Shell) {
        self.shell = shell
    }

    /// A locked view over the pages of `folder` whose documents start with `script`, `window.host`.
    /// The shell has been started.
    static func make(shell: Shell, folder: URL, policy: String, script: String, store: WKContentRuleListStore = .default(),
                     now: @escaping @MainActor () -> ContinuousClock.Instant = { .now }) async throws -> PageBridge {
        let bridge = PageBridge(shell: shell)
        bridge.hold(try await PageView.make(folder: folder, policy: policy,
                                            script: PageScript(source: script, handler: PageRequests(bridge)), store: store, now: now))
        // The main queue keeps the order of the events and of a new view, which tasks of the main actor do not promise.
        shell.connectPage(send: { [weak bridge] view, event, text in
            DispatchQueue.main.async { MainActor.assumeIsolated { bridge?.send(view, event, text) } }
        }, renew: { [weak bridge] in
            DispatchQueue.main.async { MainActor.assumeIsolated { bridge?.renew() } }
        })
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
            handOvers = [:] // what the document before was handing over has no request to come
            shell.page(.loaded, view: view)
            return reply(nil, nil)
        }
        let hand = body["hand"] as? Int
        // A hand-over is the main frame's alone: a frame's message touches nothing held.
        if hand != nil, origin == nil { return reply(nil, "refused: wrong shape") }
        if let hand, body["data"] != nil {
            guard take(hand, body) else {
                handOvers[hand] = nil
                return reply(nil, "refused: wrong shape")
            }
            return reply("", nil)
        }
        guard let channel = body["channel"] as? String, let args = body["args"] as? String
        else { return reply(nil, "refused: wrong shape") }
        var beside: [Carried] = []
        if let hand {
            guard let arrays = handOvers.removeValue(forKey: hand), arrays.allSatisfy({ $0.filled == $0.bytes.count })
            else { return reply(nil, "refused: wrong shape") }
            beside = arrays.map(\.bytes)
        }
        shell.pageRequest(view: view, origin: origin, channel: channel, args: args, beside: beside) { answer in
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

    private func hold(_ made: PageView) {
        // The view holds these strongly (`PageView.processEnded`): the bridge is captured weakly.
        made.processEnded = { [weak self] in self?.ended() }
        page = made
    }

    /// Another web view in place of this one, for a switch of person (persons design, P3): a request carries the number of
    /// the current view, not of the page that sent it, so a page loaded again in the same one could reach the next person.
    private func renew() {
        // Off the screen first: with the old `PageView` let go, its web view has none of the delegates of the lockdown.
        page.webView.removeFromSuperview()
        hold(page.again())
        ended()
        page.load()
    }

    /// Joins one piece into its array. False for no piece, one out of turn, or one past what may be held.
    private func take(_ hand: Int, _ body: [String: Any]) -> Bool {
        guard let index = body["index"] as? Int, let size = body["size"] as? Int,
              let offset = body["offset"] as? Int, let text = body["data"] as? String else { return false }
        var arrays = handOvers[hand] ?? []
        // An array starts at its first piece, in its turn, once the one before it is whole.
        if offset == 0, index == arrays.count, arrays.last.map({ $0.filled == $0.bytes.count }) ?? true {
            let held = handOvers.values.joined().reduce(0) { $0 + $1.bytes.count }
            guard size > 0, size <= Self.mostHeld - held, let bytes = Carried(count: size) else { return false }
            arrays.append((bytes, 0))
        }
        return autoreleasepool { // the piece's own copies go as soon as it is in
            guard let one = arrays.last, index == arrays.count - 1, offset == one.filled, size == one.bytes.count,
                  let base = one.bytes.base, let data = Data(base64Encoded: text), !data.isEmpty, data.count <= size - offset
            else { return false }
            UnsafeMutableRawBufferPointer(start: base + offset, count: data.count).copyBytes(from: data)
            arrays[index].filled += data.count
            handOvers[hand] = arrays
            return true
        }
    }

    private func opened() {
        view += 1
        shell.page(.opened, view: view)
    }

    private func ended() {
        handOvers = [:]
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
