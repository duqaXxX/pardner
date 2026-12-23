import Network
import WebKit
import XCTest

/// The locked web view (design M4), a real `WKWebView`: what a page of the build loads, and what
/// it cannot do. Each refusal is measured against a listener on this Mac, with a control view
/// that has no lockdown and shows that the listener would have seen the attempt.
@MainActor
final class PageViewTests: XCTestCase {
    private var pages: PageFolder!
    private var store: WKContentRuleListStore!
    /// Held: a web view holds its UI delegate weakly.
    private var opener: Opener!

    /// Rules that block nothing a test asks for, to look at the layers behind the rule list.
    private let open = #"[{"trigger":{"url-filter":"^https://nowhere\\.invalid/"},"action":{"type":"block"}}]"#

    private nonisolated(unsafe) static var policy: Result<String, Error>?

    /// The desktop's own content policy, the string the build gives the phone's view.
    private static func contentPolicy() throws -> String {
        if let policy { return try policy.get() }
        let read = Result { () -> String in
            let node = Process()
            node.executableURL = URL(fileURLWithPath: try Repository.node())
            let module = URL(fileURLWithPath: Repository.root + "/app/main/content-policy.ts").absoluteString
            node.arguments = ["--input-type=module", "-e", "process.stdout.write((await import(\(quoted(module)))).contentPolicy('full'))"]
            let out = Pipe()
            node.standardOutput = out
            try node.run()
            let watchdog = DispatchWorkItem { node.terminate() }
            DispatchQueue.global().asyncAfter(deadline: .now() + 60, execute: watchdog)
            let said = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            node.waitUntilExit()
            watchdog.cancel()
            guard node.terminationStatus == 0, said.hasPrefix("default-src 'none'") else { throw NSError(domain: "content-policy", code: Int(node.terminationStatus)) }
            return said
        }
        policy = read
        return try read.get()
    }

    override func setUp() async throws {
        pages = try PageFolder()
        opener = Opener()
        store = WKContentRuleListStore(url: URL(fileURLWithPath: pages.outside + "/rules", isDirectory: true))
        // What a Vite build emits: a module script, a lazy chunk, a stylesheet and an image.
        try pages.write("index.html", """
        <!doctype html><html><head><meta charset="utf-8">
        <script type="module" crossorigin src="/assets/main.js"></script>
        <link rel="stylesheet" crossorigin href="/assets/main.css">
        </head><body><img id="dot" src="/assets/dot.png"></body></html>
        """)
        try pages.write("assets/main.js", """
        const { lazy } = await import("./lazy.js");
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="3"/>';
        const blob = new Image();
        blob.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        const dot = document.getElementById("dot");
        const sized = (image) => image.decode().then(() => image.naturalWidth, () => 0);
        window.loaded = { lazy, blob: await sized(blob), dot: await sized(dot) };
        """)
        try pages.write("assets/lazy.js", "export const lazy = 'chunk';")
        try pages.write("assets/main.css", "body { color: rgb(1, 2, 3); }")
        try pages.write("assets/dot.png", try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")))
    }

    // MARK: - Views

    private func locked(policy: String? = nil, rules: String? = nil, proxy: NWEndpoint? = nil,
                        now: @escaping @MainActor () -> ContinuousClock.Instant = { .now }) async throws -> PageView {
        let view = try await PageView.make(folder: pages.url, policy: try policy ?? Self.contentPolicy(), rules: rules ?? PageView.rules,
                                           proxy: proxy ?? PageView.deadProxy, store: store, now: now)
        try await load(view.webView) { view.load() }
        return view
    }

    /// The same pages with no lockdown at all: no policy, no rules, no delegate that refuses.
    private func control() async throws -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(PageScheme(folder: pages.url, policy: ""), forURLScheme: "app")
        configuration.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: configuration)
        web.uiDelegate = opener
        try await load(web) { web.load(URLRequest(url: URL(string: "app://phone/")!)) }
        return web
    }

    private func load(_ web: WKWebView, _ start: () -> Void) async throws {
        start()
        try await until("the page loads") { await (try? self.js(web, "return typeof window.loaded")) as? String == "object" }
    }

    @discardableResult
    private func js(_ web: WKWebView, _ body: String, _ arguments: [String: Any] = [:]) async throws -> Any? {
        try await web.callAsyncJavaScript(body, arguments: arguments, contentWorld: .page)
    }

    private func until(_ what: String, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let limit = Date().addingTimeInterval(20)
        while !(await condition()) {
            if Date() > limit { return XCTFail("timed out waiting for \(what)", file: file, line: line) }
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    /// Time for an attempt that the control has already shown to arrive.
    private func settle() async throws { try await Task.sleep(for: .seconds(1)) }

    private func stays(_ web: WKWebView, file: StaticString = #filePath, line: UInt = #line) async throws {
        try await settle()
        let here = try await js(web, "return window.here") as? Int
        XCTAssertEqual(here, 1, "the page was left", file: file, line: line)
        XCTAssertEqual(web.url?.absoluteString, "app://phone/", file: file, line: line)
    }

    // MARK: - What a build's page gets

    func testABuildsPageLoadsWholeUnderThePolicy() async throws {
        let view = try await locked()
        let loaded = try await js(view.webView, "return [loaded.lazy, loaded.blob, loaded.dot, getComputedStyle(document.body).color]") as? [Any]
        XCTAssertEqual(loaded as NSArray?, ["chunk", 3, 1, "rgb(1, 2, 3)"] as NSArray)
    }

    /// The phone's own `@font-face` rules and font files, and what `app/pages` decodes and draws
    /// pictures with: Lockdown Mode takes features from WebKit, and these it has to leave.
    func testTheAppsFontsAndPictureCallsWorkInLockdownMode() async throws {
        let phone = "app/pages/phone/"
        try pages.write("assets/main.css", try Repository.text(phone + "fonts.css"))
        let fonts = try FileManager.default.contentsOfDirectory(atPath: Repository.root + "/" + phone + "fonts")
        for font in fonts { try pages.write("assets/fonts/" + font, try Data(contentsOf: URL(fileURLWithPath: Repository.root + "/" + phone + "fonts/" + font))) }
        let view = try await locked()

        let faces = try await js(view.webView, """
        return await Promise.all([...document.fonts].map((face) => face.load().then(() => face.status, (error) => error.name)));
        """) as? [String]
        XCTAssertEqual(faces, Array(repeating: "loaded", count: fonts.count))
        XCTAssertEqual(fonts.count, 13)
        // A family that drew nothing would measure as its fallback does.
        let drawn = try await js(view.webView, """
        const width = (family) => {
          const span = document.body.appendChild(document.createElement("span"));
          span.textContent = "Wilma 0123 pardner";
          span.style.cssText = `position: absolute; white-space: nowrap; font: 40px ${family}`;
          return span.getBoundingClientRect().width;
        };
        return ["Inter", "Space Grotesk", "JetBrains Mono"].map((name) => width(`"${name}", serif`) !== width("serif"));
        """) as? [Bool]
        XCTAssertEqual(drawn, [true, true, true])
        // Bold is drawn bold: the ink of a heavier weight is more. A variable font fails here, since
        // Lockdown Mode draws it at its default weight whatever is asked.
        let heavier = try await js(view.webView, """
        const ink = (family, weight) => {
          const canvas = document.createElement("canvas");
          canvas.width = 600;
          canvas.height = 60;
          const context = canvas.getContext("2d");
          context.font = `${weight} 40px "${family}"`;
          context.fillText("Wilma 0123 pardner", 0, 45);
          const pixels = context.getImageData(0, 0, 600, 60).data;
          let sum = 0;
          for (let i = 3; i < pixels.length; i += 4) sum += pixels[i];
          return sum;
        };
        return ["Inter", "Space Grotesk", "JetBrains Mono"].map(
          (name) => ink(name, 500) > ink(name, 400) && ink(name, 700) > ink(name, 400) * 1.15);
        """) as? [Bool]
        XCTAssertEqual(heavier, [true, true, true])

        // The four types a thread draws, the orientation option, the composer's `OffscreenCanvas`
        // and the segmenter the Markdown reads by.
        let pictures = try await js(view.webView, """
        const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
        const size = async (blob) => {
          try {
            const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
            return `${bitmap.width}x${bitmap.height}`;
          } catch (error) { return error.name; }
        };
        const canvas = new OffscreenCanvas(3, 2);
        const context = canvas.getContext("2d");
        context.fillRect(0, 0, 3, 2);
        return [
          await size(new Blob([bytes("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")], { type: "image/png" })),
          await size(new Blob([bytes("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==")], { type: "image/gif" })),
          await size(new Blob([bytes("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA")], { type: "image/webp" })),
          await size(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 })),
          String([...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment("e\\u0301a")].length),
        ];
        """) as? [String]
        XCTAssertEqual(pictures, ["1x1", "1x1", "1x1", "3x2", "2"])
    }

    func testTheViewKeepsNothingAndRunsInLockdownMode() async throws {
        let view = try await locked()
        let configuration = view.webView.configuration
        XCTAssertFalse(configuration.websiteDataStore.isPersistent)
        XCTAssertTrue(configuration.defaultWebpagePreferences.isLockdownModeEnabled)
        XCTAssertFalse(view.webView.allowsLinkPreview)
        XCTAssertFalse(configuration.preferences.isFraudulentWebsiteWarningEnabled)
        let kinds = try await js(view.webView, """
        const frame = document.createElement("iframe");
        document.body.append(frame);
        return [typeof RTCPeerConnection, typeof RTCDataChannel, typeof frame.contentWindow.RTCPeerConnection];
        """) as? [String]
        XCTAssertEqual(kinds, ["undefined", "undefined", "undefined"])
    }

    func testARuleListThatDoesNotCompileMakesNoView() async throws {
        for rules in ["", "[", "[]", #"[{"trigger":{"url-filter":"^(app|blob):"},"action":{"type":"block"}}]"#] {
            do {
                _ = try await PageView.make(folder: pages.url, policy: "", rules: rules, store: store)
                XCTFail("a view was made with \(rules)")
            } catch {}
        }
    }

    // MARK: - The network

    /// One listener for each attempt, so that a hit names the route that was open.
    private static let attempts = ["fetch", "xhr", "image", "websocket", "beacon", "eventsource", "preconnect", "window", "stun", "turn", "framestun"]

    private func listeners() throws -> [String: Listener] {
        var out: [String: Listener] = [:]
        // WebRTC sends nothing to the loopback address, so its listeners are on the Mac's own.
        for name in Self.attempts { out[name] = try Listener(udp: name.hasSuffix("stun"), loopback: !["stun", "turn", "framestun"].contains(name)) }
        return out
    }

    private func attempt(_ web: WKWebView, _ listeners: [String: Listener], _ address: String) async throws {
        try await js(web, """
        const url = (name) => `http://127.0.0.1:${ports[name]}/`;
        window.kept = [];
        const ice = (Connection, server) => {
          const connection = new Connection({ iceServers: [server] });
          kept.push(connection);
          connection.createDataChannel("d");
          connection.createOffer().then((offer) => connection.setLocalDescription(offer));
        };
        const attempts = {
          fetch: () => { fetch(url("fetch")).catch(() => {}); },
          xhr: () => { const request = new XMLHttpRequest(); request.open("GET", url("xhr")); request.send(); },
          image: () => { new Image().src = url("image"); },
          websocket: () => { kept.push(new WebSocket(`ws://127.0.0.1:${ports.websocket}/`)); },
          beacon: () => { navigator.sendBeacon(url("beacon"), "x"); },
          eventsource: () => { kept.push(new EventSource(url("eventsource"))); },
          preconnect: () => { document.head.append(Object.assign(document.createElement("link"), { rel: "preconnect", href: url("preconnect") })); },
          window: () => { window.open(url("window")); },
          stun: () => { ice(RTCPeerConnection, { urls: `stun:${address}:${ports.stun}` }); },
          turn: () => { ice(RTCPeerConnection, { urls: `turn:${address}:${ports.turn}?transport=tcp`, username: "u", credential: "p" }); },
          framestun: () => {
            const frame = document.createElement("iframe");
            document.body.append(frame);
            ice(frame.contentWindow.RTCPeerConnection, { urls: `stun:${address}:${ports.framestun}` });
          },
        };
        for (const run of Object.values(attempts)) { try { run(); } catch {} }
        """, ["ports": listeners.mapValues(\.port), "address": address])
    }

    private func assertNothingGetsOut(policy: String) async throws {
        let address = try XCTUnwrap(Listener.address(), "no network address on this Mac: WebRTC cannot be measured")
        let (ours, theirs) = (try listeners(), try listeners())
        let view = try await locked(policy: policy)
        let control = try await control()
        try await attempt(view.webView, ours, address)
        try await attempt(control, theirs, address)
        for name in Self.attempts {
            try await until("the control's \(name)") { !theirs[name]!.hits.all.isEmpty }
        }
        try await settle()
        for name in Self.attempts { XCTAssertEqual(ours[name]!.hits.all, [], name) }
    }

    func testNothingGetsOutUnderThePolicy() async throws {
        try await assertNothingGetsOut(policy: Self.contentPolicy())
    }

    /// The first layer holds on its own: the same attempts with no content policy.
    func testNothingGetsOutWithNoPolicyEither() async throws {
        try await assertNothingGetsOut(policy: "")
    }

    /// The navigation delegate alone: no policy, no rule list in the way, and 127.0.0.1 passes the proxy.
    func testNoNavigationLeavesThePages() async throws {
        let view = try await locked(policy: "", rules: open)
        let listener = try Listener()
        let web = view.webView
        try await js(web, "window.here = 1")
        let away = "http://127.0.0.1:\(listener.port)/"
        for script in [
            "location.href = away",
            "const a = document.createElement('a'); a.href = away; a.target = '_blank'; document.body.append(a); a.click()",
            "const f = document.createElement('form'); f.action = away; f.method = 'post'; document.body.append(f); f.submit()",
            "const f = document.createElement('iframe'); f.src = away; document.body.append(f)",
            "location.href = 'app://other/'",
            "location.href = 'app://phone:80/'",
            "location.href = 'app://user@phone/'",
            "location.href = 'about:blank'",
            "location.href = URL.createObjectURL(new Blob(['<p>blob</p>'], { type: 'text/html' }))",
        ] {
            try await js(web, script, ["away": away])
            try await stays(web)
        }
        XCTAssertFalse(listener.hits.all.contains { $0.hasPrefix("data ") }, "\(listener.hits.all)")
        let control = try await control()
        try await js(control, "location.href = away", ["away": away])
        try await until("the control's navigation") { listener.hits.all.contains { $0.hasPrefix("data ") } }
    }

    /// A link's click opens a bare connection that no layer stops (shell probes, 2026-12-22): it
    /// carries no byte.
    func testALinksClickSendsNothing() async throws {
        let view = try await locked()
        let listener = try Listener()
        try await js(view.webView, "window.here = 1; const a = document.createElement('a'); a.href = away; document.body.append(a); a.click()",
                     ["away": "http://127.0.0.1:\(listener.port)/secret"])
        try await stays(view.webView)
        XCTAssertEqual(listener.hits.all.filter { $0.hasPrefix("data ") }, [])
    }

    /// The proxy behind the rule list, with a listener standing in for the dead port: what the
    /// rules would let through to a public address (TEST-NET-3, no host) is handed to it.
    func testTheDeadProxyTakesWhatTheRulesWouldLetThrough() async throws {
        let listener = try Listener()
        let port = try XCTUnwrap(NWEndpoint.Port(rawValue: UInt16(listener.port)))
        let view = try await locked(policy: "", rules: open, proxy: .hostPort(host: "127.0.0.1", port: port))
        try await js(view.webView, "new Image().src = 'https://203.0.113.1/'")
        try await until("the proxy asked") { listener.hits.all.contains { $0.hasPrefix("data CONNECT 203.0.113.1:443") } }
    }

    // MARK: - Refusals of the page's requests

    func testDialogsAreRefused() async throws {
        let view = try await locked()
        let answers = try await js(view.webView, "alert('a'); return [confirm('b'), prompt('c', 'd') === null]") as? [Bool]
        XCTAssertEqual(answers, [false, true])
    }

    func testNoNewWindowIsMade() async throws {
        let view = try await locked()
        let none = try await js(view.webView, "return window.open('app://phone/') === null && window.open('app://phone/', '_blank') === null") as? Bool
        XCTAssertEqual(none, true)
        let control = try await control()
        let made = try await js(control, "return window.open('app://phone/') !== null") as? Bool
        XCTAssertEqual(made, true)
    }

    /// Lockdown Mode takes the capture API from the page, and the view refuses what a WebKit that
    /// kept it would ask. No capture is ever asked for here: on a page that is not on screen WebKit
    /// holds the request for ever, and macOS may ask the person at the Mac.
    func testCameraMicrophoneAndLocationAreRefused() async throws {
        let view = try await locked()
        let control = try await control()
        let kind = "return typeof navigator.mediaDevices"
        let free = try await js(control, kind) as? String
        XCTAssertEqual(free, "object")
        let taken = try await js(view.webView, kind) as? String
        XCTAssertEqual(taken, "undefined")
        let frame = try await mainFrame(of: control)
        for type in [WKMediaCaptureType.camera, .microphone, .cameraAndMicrophone] {
            let answer = await view.webView(view.webView, decideMediaCapturePermissionsFor: frame.securityOrigin, initiatedBy: frame, type: type)
            XCTAssertEqual(answer, .deny)
        }
        if #available(macOS 27.0, *) {
            let answer = await view.webView(view.webView, requestGeolocationPermissionFor: frame.securityOrigin, initiatedBy: frame)
            XCTAssertEqual(answer, .deny)
        }
    }

    /// A file input opens nothing: attachments are not in the phone's first version (design). The
    /// parameters are those of a real input, taken by the control view.
    func testAFileInputIsAnsweredWithNoFile() async throws {
        let view = try await locked()
        let control = try await control()
        try await js(control, "const input = document.createElement('input'); input.type = 'file'; document.body.append(input); input.click()")
        try await until("the panel asked for") { opener.asked != nil }
        let (parameters, frame) = try XCTUnwrap(opener.asked)
        var answers: [[URL]?] = []
        view.webView(view.webView, runOpenPanelWith: parameters, initiatedByFrame: frame) { answers.append($0) }
        XCTAssertEqual(answers, [nil])
    }

    /// WebKit asks a delegate only for what it responds to: a method whose signature drifts from
    /// the protocol's is silently never called, and several defaults refuse on their own.
    func testEveryRefusalIsADelegateMethodWebKitCalls() async throws {
        let view = try await locked()
        for name in [
            "webView:decidePolicyForNavigationAction:decisionHandler:",
            "webViewWebContentProcessDidTerminate:",
            "webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:",
            "webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:",
            "webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:",
            "webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:",
            "webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:",
            "webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:",
            "webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:",
        ] {
            XCTAssertTrue(view.responds(to: NSSelectorFromString(name)), name)
        }
        XCTAssertTrue(view.webView.navigationDelegate === view)
        XCTAssertTrue(view.webView.uiDelegate === view)
    }

    private func mainFrame(of web: WKWebView) async throws -> WKFrameInfo {
        let taken = Frames()
        web.configuration.userContentController.add(taken, name: "frame")
        defer { web.configuration.userContentController.removeScriptMessageHandler(forName: "frame") }
        try await js(web, "webkit.messageHandlers.frame.postMessage(0)")
        try await until("the frame") { taken.frame != nil }
        return try XCTUnwrap(taken.frame)
    }

    func testADownloadIsRefused() async throws {
        let view = try await locked()
        try await js(view.webView, "window.here = 1; const a = document.createElement('a'); a.href = '/assets/dot.png'; a.download = 'x.png'; document.body.append(a); a.click()")
        try await stays(view.webView)
    }

    /// Ends the page's process as a crash does, once the view has one.
    private func endProcess(of view: PageView) async throws {
        XCTAssertTrue(view.webView.responds(to: NSSelectorFromString("_webProcessIdentifier")))
        let process = { view.webView.value(forKey: "_webProcessIdentifier") as? Int32 ?? 0 }
        try await until("a process") { process() > 0 }
        XCTAssertNotEqual(process(), getpid())
        kill(process(), SIGKILL)
    }

    private func isLoaded(_ view: PageView) async -> Bool {
        await (try? js(view.webView, "return window.here === undefined && typeof window.loaded === 'object'")) as? Bool == true
    }

    func testThePageIsLoadedAgainWhenItsProcessEnds() async throws {
        let view = try await locked()
        var told: [Bool] = []
        view.processEnded = { told.append(view.webView.isLoading) }
        try await js(view.webView, "window.here = 1")
        try await endProcess(of: view)
        try await until("the page again") { await self.isLoaded(view) }
        // Once, and before the load starts, so that the owner can end what spoke to the old page.
        XCTAssertEqual(told, [false])
    }

    /// A page whose process ends on every load is not loaded without limit: a second end within
    /// 30 s waits for the owner to say that the app is active. The clock is the test's own.
    func testAProcessThatEndsAgainSoonWaitsForTheAppToBeActive() async throws {
        var time = ContinuousClock.now
        let view = try await locked(now: { time })
        var ends = 0
        view.processEnded = { ends += 1 }

        func endAndLoad(_ what: String) async throws {
            try await js(view.webView, "window.here = 1")
            try await endProcess(of: view)
            try await until(what) { await self.isLoaded(view) }
        }
        func endAndStay(_ count: Int) async throws {
            try await endProcess(of: view)
            try await until("the owner told") { ends == count }
            try await settle()
            XCTAssertFalse(view.webView.isLoading)
            let loaded = await isLoaded(view)
            XCTAssertFalse(loaded, "the page was loaded after end \(count)")
        }
        func activate() async throws {
            view.appBecameActive()
            view.appBecameActive()
            try await until("the page once the app is active") { await self.isLoaded(view) }
        }
        /// With the page up, or one the owner loaded itself, becoming active loads nothing.
        func assertActiveLoadsNothing() async throws {
            try await js(view.webView, "window.here = 1")
            view.appBecameActive()
            try await settle()
            let here = try await js(view.webView, "return window.here") as? Int
            XCTAssertEqual(here, 1, "the page was loaded again")
        }

        try await assertActiveLoadsNothing()
        try await endAndLoad("the page after the first end")
        time += .seconds(29)
        try await endAndStay(2)
        try await activate()
        try await assertActiveLoadsNothing()
        // The page the owner asked for ends too: it waits again.
        try await endAndStay(3)
        view.load()
        try await until("the page the owner loads") { await self.isLoaded(view) }
        try await assertActiveLoadsNothing()
        // 30 s after the last end, one is loaded at once again.
        time += .seconds(30)
        try await endAndLoad("the page after a quiet 30 s")
        XCTAssertEqual(ends, 4)
    }
}

/// The frame a page's message came from, the one way a test gets a `WKFrameInfo`.
final class Frames: NSObject, WKScriptMessageHandler {
    private(set) var frame: WKFrameInfo?
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { frame = message.frameInfo }
}

/// The control view's delegate: new windows are made, and a file panel is noted and cancelled.
final class Opener: NSObject, WKUIDelegate {
    private var made: [WKWebView] = []
    private(set) var asked: (WKOpenPanelParameters, WKFrameInfo)?

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        asked = (parameters, frame)
        completionHandler(nil)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let web = WKWebView(frame: .zero, configuration: configuration)
        made.append(web)
        return web
    }
}

/// A TCP or UDP port of this Mac that records what reaches it, and answers an HTTP request.
final class Listener: @unchecked Sendable {
    let hits = Recorder<String>()
    private let listener: NWListener
    private let queue = DispatchQueue(label: "listener")
    private(set) var port = 0

    init(udp: Bool = false, loopback: Bool = true) throws {
        let parameters: NWParameters = udp ? .udp : .tcp
        if loopback { parameters.requiredInterfaceType = .loopback }
        listener = try NWListener(using: parameters)
        let hits = hits, queue = queue
        listener.newConnectionHandler = { connection in
            hits.append("connected")
            connection.start(queue: queue)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, _, _ in
                guard let data, !data.isEmpty else { return }
                hits.append("data " + String(decoding: data.prefix(40), as: UTF8.self))
                let answer = "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                connection.send(content: Data(answer.utf8), completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 10) == .success, let port = listener.port else { throw URLError(.cannotConnectToHost) }
        self.port = Int(port.rawValue)
    }

    deinit { listener.cancel() }

    /// The first IPv4 address of a network interface of this Mac.
    static func address() -> String? {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0 else { return nil }
        defer { freeifaddrs(list) }
        for entry in sequence(first: list, next: { $0?.pointee.ifa_next }) {
            guard let entry = entry?.pointee, let address = entry.ifa_addr, address.pointee.sa_family == sa_family_t(AF_INET),
                  String(cString: entry.ifa_name).hasPrefix("en") else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let text = String(decoding: host.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            if !text.hasPrefix("169.254.") { return text }
        }
        return nil
    }
}
