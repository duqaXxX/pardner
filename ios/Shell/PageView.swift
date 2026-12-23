import Network
import WebKit

/// The page's side of the bridge (design M4): the script each document starts with, in the page's
/// own world, and the handler of the requests it sends.
struct PageScript {
    static let handlerName = "host"
    let source: String
    let handler: any WKScriptMessageHandlerWithReply
}

/// The web view of the shared pages, locked down (design M4): the desktop's lockdown
/// (`desktop/main/lockdown.ts`) layer by layer in WebKit's terms. It loads nothing but
/// `app://phone/`, keeps nothing of a page on disk and gives the page no permission, new window,
/// JavaScript dialog, file panel or download. It is made only with its rule list
/// compiled and attached, so no page loads before. The owner holds it: the web view holds its
/// delegates weakly.
@MainActor
final class PageView: NSObject, WKNavigationDelegate, WKUIDelegate {
    /// Every URL is blocked but those of the pages and the `blob:` URLs they make (the images).
    /// `url-filter` takes no disjunction, so each is a rule of its own (shell probes, 2026-12-22).
    static let rules = #"""
    [{"trigger":{"url-filter":".*"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^app://phone/"},"action":{"type":"ignore-previous-rules"}},
     {"trigger":{"url-filter":"^blob:app://phone/"},"action":{"type":"ignore-previous-rules"}}]
    """#

    /// A port of this device that nothing listens on, as the desktop's dead proxy.
    static let deadProxy = NWEndpoint.hostPort(host: "127.0.0.1", port: 9)

    private static let home = URL(string: PageScheme.origin + "/")!

    /// An end of the page's process sooner than this after the last one loads nothing by itself.
    private static let quiet = Duration.seconds(30)

    let webView: WKWebView
    /// Told every time the page's process ends, before any load: what spoke to the old page is the
    /// owner's to end.
    var processEnded: (() -> Void)?
    private let now: @MainActor () -> ContinuousClock.Instant
    private var lastEnd: ContinuousClock.Instant?
    /// The process ended twice in a short time, and nothing was loaded since.
    private var unloaded = false

    /// A view over the pages of `folder`, sent with the content security policy `policy`. It throws
    /// when `rules` does not compile, and then there is no view to load anything into.
    static func make(folder: URL, policy: String, rules: String = PageView.rules, proxy: NWEndpoint = PageView.deadProxy,
                     script: PageScript? = nil, store: WKContentRuleListStore = .default(),
                     now: @escaping @MainActor () -> ContinuousClock.Instant = { .now }) async throws -> PageView {
        guard let list = try await store.compileContentRuleList(forIdentifier: "phone", encodedContentRuleList: rules) else {
            throw CocoaError(.coderInvalidValue)
        }
        return PageView(folder: folder, policy: policy, rules: list, proxy: proxy, script: script, now: now)
    }

    private init(folder: URL, policy: String, rules: WKContentRuleList, proxy: NWEndpoint, script: PageScript?,
                 now: @escaping @MainActor () -> ContinuousClock.Instant) {
        self.now = now
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(PageScheme(folder: folder, policy: policy), forURLScheme: PageScheme.scheme)
        let data = WKWebsiteDataStore.nonPersistent()
        // A proxy that leads nowhere, behind the rule list. It is not a whole layer: the device's
        // own addresses (`localhost` included) are known to pass it.
        var dead = ProxyConfiguration(httpCONNECTProxy: proxy)
        dead.allowFailover = false
        data.proxyConfigurations = [dead]
        configuration.websiteDataStore = data
        // WebRTC passes the rule list, the content policy and the proxy, and a frame has its own:
        // of what was tried, only Lockdown Mode takes it away (shell probes, 2026-12-22).
        configuration.defaultWebpagePreferences.isLockdownModeEnabled = true
        configuration.userContentController.add(rules)
        if let script {
            configuration.userContentController.addUserScript(
                WKUserScript(source: script.source, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
            configuration.userContentController.addScriptMessageHandler(script.handler, contentWorld: .page, name: PageScript.handlerName)
        }
        // The check for fraudulent sites asks an outside service about an address, one a script can
        // choose; the pages open no site.
        configuration.preferences.isFraudulentWebsiteWarningEnabled = false
        webView = WKWebView(frame: .zero, configuration: configuration)
        // A link's preview would load its page. Set before the view is in a window, this also leaves
        // WebKit with no context menu to set up, a picture's included (read in WebKit's source,
        // 2026-12-22; unseen on a phone).
        webView.allowsLinkPreview = false
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    /// Loads the pages from their start, `app://phone/`.
    func load() {
        unloaded = false
        webView.load(URLRequest(url: Self.home))
    }

    /// The owner calls this each time the app becomes active: a page left unloaded is loaded.
    func appBecameActive() {
        if unloaded { load() }
    }

    // MARK: - WKNavigationDelegate

    /// Nothing leaves the pages. A download is never started: no answer here is `.download`, and a
    /// link that asks for one is cancelled.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        !action.shouldPerformDownload && PageScheme.isPage(action.request.url) ? .allow : .cancel
    }

    /// The page is loaded again at once. A second end within 30 s waits for `appBecameActive`: a
    /// page whose process ends on every load would else be loaded without limit.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let end = now()
        let soon = lastEnd.map { $0.duration(to: end) < Self.quiet } ?? false
        lastEnd = end
        unloaded = soon
        processEnded?()
        if !soon { load() }
    }

    // MARK: - WKUIDelegate

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }

    // The pages raise no JavaScript dialog; one that did would get no answer from the owner.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {}

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool { false }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo) async -> String? { nil }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision { .deny }

    // The selector is written out: in an SDK older than 27 the protocol has no such method, and Swift then gives this
    // one no Objective-C name, so WebKit of iOS 27 would never ask it.
    @available(iOS 27.0, macOS 27.0, *)
    @objc(webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:)
    func webView(_ webView: WKWebView, requestGeolocationPermissionFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo) async -> WKPermissionDecision { .deny }

    // A file input would else offer the camera, the photos and the files, as in Safari: the phone
    // takes no attachment.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        completionHandler(nil)
    }

    #if os(iOS)
    // No menu for a link's long press. WebKit asks this for a link alone: a picture's menu, whose
    // `Save to Photos` ends an app with no usage description for the photos, is not refused here.
    func webView(_ webView: WKWebView, contextMenuConfigurationForElement element: WKContextMenuElementInfo,
                 completionHandler: @escaping @MainActor (UIContextMenuConfiguration?) -> Void) {
        completionHandler(nil)
    }

    // With a completion handler: the header gives this one no `async` import, and an `async` method
    // of this name compiles and is never called.
    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
    #endif
}
