import WebKit
import XCTest

/// `window.host` over a real `WKWebView` (design M4): the page's requests reach the main context and
/// its events come back, over the scripts and the pages as `ios/build-resources.ts` builds them.
@MainActor
final class PageBridgeTests: XCTestCase {
    private struct Built {
        let folder: URL
        func text(_ name: String) throws -> String { try String(contentsOf: folder.appendingPathComponent(name), encoding: .utf8) }
        var pages: URL { folder.appendingPathComponent("pages", isDirectory: true) }
    }

    private nonisolated(unsafe) static var cached: Result<Built, Error>?

    private static func built() throws -> Built {
        if let cached { return try cached.get() }
        let made = Result { () -> Built in
            let out = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-built-\(UUID().uuidString)")
            try Repository.runNode([Repository.root + "/ios/build-resources.ts", out.path])
            return Built(folder: out)
        }
        cached = made
        return try made.get()
    }

    override class func tearDown() {
        if case .success(let built) = cached { try? FileManager.default.removeItem(at: built.folder) }
        cached = nil
    }

    private var rules: PageFolder!
    private var store: WKContentRuleListStore!

    override func setUp() async throws {
        rules = try PageFolder()
        store = WKContentRuleListStore(url: URL(fileURLWithPath: rules.outside + "/rules", isDirectory: true))
    }

    /// A main context that answers each request with the arguments it was given, twice, and tells each
    /// loaded view one event; `seen` holds what it was told.
    private let echo = """
    var seen = [];
    mainHost.page.listen({
      opened: (view) => seen.push("opened " + view),
      loaded: (view) => { seen.push("loaded " + view); mainHost.page.send(view, "link:light", '"told ' + view + '"'); },
      gone: (view) => seen.push("gone " + view),
      request: (from, channel, args, reply) => {
        seen.push([from.view, String(from.origin), channel].join(" "));
        if (channel === "link:sync") mainHost.page.send(from.view, "link:light", JSON.stringify("\\u2603 </script> \\u2028 ' \\" \\\\"));
        if (channel === "pairing:retry") return reply({ is: "refused", message: "refused: pairing:retry (test)" });
        const answer = channel === "app:info" ? JSON.stringify(seen.join()) : args;
        reply({ is: "ok", text: answer });
        reply({ is: "ok", text: '"a second answer"' });
      },
    });
    """

    private func shell(main: String) throws -> Harness {
        try Harness(enclave: SoftwareEnclave(), scripts: ShellScripts(main: main, link: try Self.built().text("link.js")))
    }

    private func bridge(_ harness: Harness, pages: URL? = nil, policy: String? = nil) async throws -> PageBridge {
        let built = try Self.built()
        let bridge = try await PageBridge.make(shell: harness.shell, folder: pages ?? built.pages, policy: try policy ?? built.text("policy.txt"),
                                               script: try built.text("bridge.js"), store: store)
        bridge.page.load()
        try await until("the page loads", bridge, "return document.readyState === 'complete' && typeof window.host === 'object'")
        return bridge
    }

    @discardableResult
    private func js(_ bridge: PageBridge, _ body: String) async throws -> Any? {
        try await bridge.page.webView.callAsyncJavaScript(body, arguments: [:], contentWorld: .page)
    }

    private func until(_ what: String, _ bridge: PageBridge, _ body: String, file: StaticString = #filePath, line: UInt = #line) async throws {
        let limit = Date().addingTimeInterval(30)
        while await (try? js(bridge, body)) as? Bool != true {
            if Date() > limit { return XCTFail("timed out waiting for \(what)", file: file, line: line) }
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    private func refusal(_ bridge: PageBridge, _ call: String) async throws -> String {
        try await js(bridge, "return await \(call).then(() => 'answered', (error) => error.message)") as? String ?? "<not a string>"
    }

    // MARK: the bridge alone

    func testARequestCarriesBytesBothWaysAndAnEventReachesThePage() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        // The echoed arguments are the request's own, decoded by the page's codec.
        let bytes = try await js(bridge, """
        const answer = await window.host.fetchFile({ bytes: new Uint8Array([0, 1, 255]), name: "\\u2603 </script>\\u2028" });
        return [Array.from(answer[0].bytes), answer[0].bytes instanceof Uint8Array, answer[0].name];
        """) as? [Any]
        XCTAssertEqual(bytes as NSArray?, [[0, 1, 255], true, "\u{2603} </script>\u{2028}"] as NSArray)
        let seen = try await js(bridge, "return await window.host.appInfo()") as? String
        XCTAssertEqual(seen?.components(separatedBy: ",").first, "opened 1")
        XCTAssertTrue(seen?.contains("1 app://phone files:fetch") == true, seen ?? "nil")
        let why = try await refusal(bridge, "window.host.retry()")
        XCTAssertEqual(why, "refused: pairing:retry (test)")

        // The text of an event reaches the listener as it is: it is an argument, never part of the script.
        try await js(bridge, "window.heard = []; window.host.onLight((light) => window.heard.push(light)); await window.host.sync()")
        try await until("the event", bridge, "return window.heard.length === 1")
        let heard = try await js(bridge, "return window.heard") as? [String]
        XCTAssertEqual(heard, ["\u{2603} </script> \u{2028} ' \" \\"])

        // A page that loads again is the same view, and the main context hears of its load.
        try await js(bridge, "window.here = 1")
        bridge.page.load()
        try await until("the second load", bridge, "return window.here === undefined && (await window.host.appInfo()).split('loaded 1').length === 3")
    }

    func testAnEventOfAViewThatIsNotTheCurrentOneIsDropped() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        try await js(bridge, "window.heard = []; window.host.onLight((light) => window.heard.push(light))")
        // Both go by the main queue, in turn: the second is heard after the first was looked at.
        harness.shell.sendToPage(bridge.view + 1, "link:light", "\"of another view\"")
        harness.shell.sendToPage(bridge.view, "link:light", "\"of this one\"")
        try await until("the event", bridge, "return window.heard.includes('of this one')")
        let other = try await js(bridge, "return window.heard.includes('of another view')") as? Bool
        XCTAssertEqual(other, false)
    }

    func testARequestWithNoListenerIsRefused() async throws {
        let harness = try shell(main: "")
        let bridge = try await bridge(harness)
        let why = try await refusal(bridge, "window.host.appInfo()")
        XCTAssertEqual(why, "refused: the app is not ready")
    }

    func testAMessageThatIsNoRequestIsRefused() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        for body in ["'x'", "{}", "{ channel: 1, args: '[]' }", "{ channel: 'app:info' }"] {
            let why = try await refusal(bridge, "window.webkit.messageHandlers.host.postMessage(\(body))")
            XCTAssertEqual(why, "refused: wrong shape", body)
        }
    }

    func testAFrameHasNoWindowHostAndNoOriginToSendFrom() async throws {
        let pages = try PageFolder()
        try pages.write("index.html", "<!doctype html><meta charset=\"utf-8\"><iframe src=\"/frame.html\"></iframe>")
        try pages.write("frame.html", "<!doctype html><meta charset=\"utf-8\"><p>frame</p>")
        let harness = try shell(main: echo)
        // The app's policy allows no frame; this one does, to reach the layer behind it.
        let bridge = try await bridge(harness, pages: pages.url, policy: "default-src 'self'")
        try await until("the frame", bridge, "return frames[0]?.document.querySelector('p') !== null")
        let hosts = try await js(bridge, "return [typeof window.host, typeof frames[0].host]") as? [String]
        XCTAssertEqual(hosts, ["object", "undefined"])
        try await js(bridge, "await frames[0].webkit.messageHandlers.host.postMessage({ channel: 'link:sync', args: '[]' })")
        let seen = try await js(bridge, "return await window.host.appInfo()") as? String
        XCTAssertTrue(seen?.contains("1 undefined link:sync") == true, seen ?? "nil")
        // A frame cannot say the page has loaded.
        let why = try await refusal(bridge, "frames[0].webkit.messageHandlers.host.postMessage({ loaded: true })")
        XCTAssertEqual(why, "refused: wrong shape")
    }

    /// The state said again at a load reaches a listener the page's module scripts register: what the
    /// main context hears as a load is the document's own `load`, which comes after them.
    func testALoadIsToldAfterThePagesModulesHaveRun() async throws {
        let pages = try PageFolder()
        try pages.write("index.html", "<!doctype html><meta charset=\"utf-8\"><script type=\"module\" crossorigin src=\"/m0.js\"></script>")
        // A module graph fetched one file after another: it is still loading when the document is parsed.
        for number in 0..<150 { try pages.write("m\(number).js", "import \"./m\(number + 1).js\";") }
        try pages.write("m150.js", "window.heard = []; window.host.onLight((light) => window.heard.push(light));")
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness, pages: pages.url)
        try await until("the event of the load", bridge, "return window.heard?.length === 1")
    }

    func testTheOriginIsThePagesForTheirMainFrameAlone() {
        XCTAssertEqual(PageBridge.origin(scheme: "app", host: "phone", port: 0, mainFrame: true), "app://phone")
        for (scheme, host, port, main) in [("app", "phone", 0, false), ("app", "main", 0, true), ("app", "phone", 8080, true), ("app", "phone.evil", 0, true),
                                           ("https", "phone", 0, true), ("", "", 0, true), ("about", "phone", 0, true)] {
            XCTAssertNil(PageBridge.origin(scheme: scheme, host: host, port: port, mainFrame: main), "\(scheme)://\(host):\(port) \(main)")
        }
    }

    // MARK: the built main context

    /// The first screen of the pairing, which the page draws once it is told the link is unpaired.
    private func isShowing(_ bridge: PageBridge) async throws {
        try await until("the first screen", bridge, """
        return document.querySelector('.pd-pairing h1')?.textContent === 'Pardner needs a relay of your own'
        """)
    }

    func testTheBuiltPageIsAnsweredAndToldTheLinksState() async throws {
        let harness = try shell(main: try Self.built().text("main.js"))
        let bridge = try await bridge(harness)
        try await isShowing(bridge)
        // The join form's name is the phone's, which `app:info` answers.
        try await js(bridge, "document.querySelector('.pd-pairing button').click()")
        try await until("the phone's name", bridge, "return [...document.querySelectorAll('.pd-pairing input')].at(-1)?.value === 'iPhone'")
        // Bytes to the router and its refusal back: the router checks as on the Mac.
        let why = try await refusal(bridge, "window.webkit.messageHandlers.host.postMessage({ channel: 'devices:handoff', args: '[]' })")
        XCTAssertEqual(why, "refused: devices:handoff (not allowed)")
        XCTAssertEqual(harness.mainFaults.all, [])
    }

    func testThePageOfANewProcessIsRegisteredAgain() async throws {
        let harness = try shell(main: try Self.built().text("main.js"))
        let bridge = try await bridge(harness)
        try await isShowing(bridge)
        try await js(bridge, "window.here = 1")
        let process = { bridge.page.webView.value(forKey: "_webProcessIdentifier") as? Int32 ?? 0 }
        XCTAssertNotEqual(process(), getpid())
        XCTAssertGreaterThan(process(), 0)
        kill(process(), SIGKILL)
        try await until("the page of a new process", bridge, "return window.here === undefined && typeof window.host === 'object'")
        try await isShowing(bridge)
        XCTAssertEqual(bridge.view, 2)
    }

    func testAViewThatIsLetGoIsFreed() async throws {
        let harness = try shell(main: echo)
        weak var held: PageBridge?
        weak var view: WKWebView?
        do {
            let bridge = try await bridge(harness)
            held = bridge
            view = bridge.page.webView
        }
        for _ in 0..<500 where held != nil || view != nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertNil(held, "the bridge is held by its view's handler or callbacks")
        XCTAssertNil(view)
    }
}
