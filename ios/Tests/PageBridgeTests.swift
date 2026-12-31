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
    /// loaded view one event; `seen` holds what it was told. `test:renew` asks for a new view, and
    /// `test:hold` keeps its reply until `test:release`.
    private let echo = """
    var seen = [];
    var held;
    mainHost.page.listen({
      opened: (view) => seen.push("opened " + view),
      loaded: (view) => { seen.push("loaded " + view); mainHost.page.send(view, "link:light", '"told ' + view + '"'); },
      gone: (view) => seen.push("gone " + view),
      request: (from, channel, args, reply) => {
        seen.push([from.view, String(from.origin), channel].join(" "));
        if (channel === "test:renew") mainHost.page.renew();
        if (channel === "test:hold") return void (held = reply);
        if (channel === "test:release") held({ is: "ok", text: '"late"' });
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
        try await eventually(what, seconds: 30, file: file, line: line) { await (try? js(bridge, body)) as? Bool == true }
    }

    private func refusal(_ bridge: PageBridge, _ call: String) async throws -> String {
        try await js(bridge, "return await \(call).then(() => 'answered', (error) => error.message)") as? String ?? "<not a string>"
    }

    /// A request of the page as `bridge.js` posts it, not waited for.
    private func post(_ bridge: PageBridge, _ channel: String) async throws {
        try await js(bridge, "void window.webkit.messageHandlers.host.postMessage({ channel: '\(channel)', args: '[]' })")
    }

    /// The main context asks for a new view, as a switch of person does; returns once its page is loaded and told.
    private func renew(_ bridge: PageBridge) async throws {
        let next = bridge.view + 1
        try await post(bridge, "test:renew")
        try await eventually("the new view", seconds: 30) { bridge.view >= next }
        try await until("the new page", bridge, "return (await window.host.appInfo()).includes('loaded \(next)')")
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

    // MARK: a new view, for another person (persons design, P3)

    func testARenewMakesANewViewWithTheNextNumberAndNothingTheOldOneKept() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        let old = bridge.page.webView
        let keep = "localStorage.setItem('kept', 'x'); sessionStorage.setItem('kept', 'x'); window.here = 1"
        let kept = "return [localStorage.getItem('kept'), sessionStorage.getItem('kept'), window.here ?? null].filter((one) => one !== null).length"
        try await js(bridge, keep)
        let before = try await js(bridge, kept) as? Int
        XCTAssertEqual(before, 3)

        try await renew(bridge)

        XCTAssertEqual(bridge.view, 2)
        XCTAssertFalse(bridge.page.webView === old)
        let after = try await js(bridge, kept) as? Int
        XCTAssertEqual(after, 0)
        // Made as the first one was: a store of its own that keeps nothing, and Lockdown Mode.
        let configuration = bridge.page.webView.configuration
        XCTAssertFalse(configuration.websiteDataStore === old.configuration.websiteDataStore)
        XCTAssertFalse(configuration.websiteDataStore.isPersistent)
        XCTAssertTrue(configuration.defaultWebpagePreferences.isLockdownModeEnabled)
        // The old target ends before the new one is there, and from then on every request is the new number's.
        let seen = (try await js(bridge, "return await window.host.appInfo()") as? String ?? "").components(separatedBy: ",")
        let gone = try XCTUnwrap(seen.firstIndex(of: "gone 1"), "\(seen)")
        XCTAssertEqual(Array(seen[gone...].prefix(2)), ["gone 1", "opened 2"])
        XCTAssertFalse(seen[gone...].contains { $0.hasPrefix("1 ") }, "\(seen)")
        XCTAssertTrue(seen[gone...].contains("2 app://phone app:info"), "\(seen)")
    }

    /// Its `PageView` is gone with the lockdown's delegates, and the app's screen puts the new view in its place only later.
    func testTheViewARenewLetsGoIsOffScreen() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        // Stands for the app's screen.
        let screen = NSView()
        let old = bridge.page.webView
        screen.addSubview(old)
        try await renew(bridge)
        XCTAssertNil(old.superview)
    }

    func testAMessageOfTheViewARenewLetGoIsRefused() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        let old = bridge.page.webView
        try await renew(bridge)
        // What the old page still runs can post: a request and the word of its load.
        for body in ["{ channel: 'test:late', args: '[]' }", "{ loaded: true }"] {
            let why = try await old.callAsyncJavaScript(
                "return await window.webkit.messageHandlers.host.postMessage(\(body)).then(() => 'answered', (error) => error.message)",
                arguments: [:], contentWorld: .page) as? String
            XCTAssertEqual(why, "refused: wrong shape", body)
        }
        let seen = try await js(bridge, "return await window.host.appInfo()") as? String ?? ""
        XCTAssertFalse(seen.contains("test:late"), seen)
        XCTAssertEqual(seen.components(separatedBy: "loaded ").count, 3, seen) // one of each view
    }

    func testAnEventForTheViewARenewLetGoReachesNeitherPage() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        let old = bridge.page.webView
        let listen = "window.heard = []; window.host.onLight((light) => window.heard.push(light))"
        try await js(bridge, listen)
        try await renew(bridge)
        try await js(bridge, listen)
        // Both go by the main queue, in turn: the second is heard after the first was looked at.
        harness.shell.sendToPage(1, "link:light", "\"of the old view\"")
        harness.shell.sendToPage(2, "link:light", "\"of this one\"")
        try await until("the event", bridge, "return window.heard.includes('of this one')")
        let new = try await js(bridge, "return window.heard.includes('of the old view')") as? Bool
        XCTAssertEqual(new, false)
        let left = try await old.callAsyncJavaScript("return window.heard.filter((one) => one.startsWith('of ')).length", arguments: [:], contentWorld: .page) as? Int
        XCTAssertEqual(left, 0)
    }

    func testTheViewARenewLetGoIsFreedAndALateReplyToItGoesNowhere() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        weak var old: WKWebView?
        old = bridge.page.webView
        try await post(bridge, "test:hold")
        try await renew(bridge)
        try await eventually("the old view freed") { old == nil }
        try await post(bridge, "test:release")
        let seen = try await js(bridge, "return await window.host.appInfo()") as? String
        XCTAssertTrue(seen?.contains("test:release") == true, seen ?? "nil")
    }

    func testThePageOfANewViewWhoseProcessEndsIsRegisteredAgain() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        try await renew(bridge)
        try await endProcess(of: bridge.page.webView)
        try await until("the page of a new process", bridge, """
        const seen = await window.host.appInfo();
        return seen.includes('gone 2,opened 3') && seen.includes('loaded 3')
        """)
        XCTAssertEqual(bridge.view, 3)
    }

    // MARK: a large array, handed over in pieces

    /// The page's bytes to the link, by every hop: the page's pieces, the joined memory, the main
    /// context, the link's context and its hash of them.
    func testALargeFileCrossesFromThePageToTheLinkWhole() async throws {
        let main = """
        var waiting;
        const link = mainHost.forkLink({ message: (text) => waiting({ is: "ok", text }), exit: () => {} });
        mainHost.page.listen({
          opened: () => {}, loaded: () => {}, gone: () => {},
          request: (from, channel, args, reply, beside) => { waiting = reply; link.post(channel, beside); },
        });
        """
        let hashing = testHelpers + """
        linkHost.port.listen((text, beside) => linkHost.port.post(JSON.stringify(beside.map((b) =>
          b.length + " " + hex(linkHost.crypto.sha256(b)))), []));
        """
        let harness = try Harness(enclave: SoftwareEnclave(), scripts: ShellScripts(main: main, link: hashing))
        let bridge = try await bridge(harness)
        let said = try await js(bridge, """
        const file = (size) => ({ name: "a.bin", type: "a/b", bytes: new Uint8Array(size).map((_, i) => i % 251) });
        const message = { is: "text", channel: "ab".repeat(32), text: "x", files: [file(7_000_000), file(65_536)] };
        return await window.host.send({ message });
        """) as? [String]
        let expected = [7_000_000, 65_536].map { size in
            "\(size) " + sha256Hex(Data((0..<size).map { UInt8($0 % 251) }))
        }
        XCTAssertEqual(said, expected)
    }

    /// One piece posted as the page's script posts it; `data` is base64.
    private func piece(_ hand: Int, _ index: Int = 0, size: Int, offset: Int = 0, data: String = "AAAA", from: String = "window") -> String {
        "\(from).webkit.messageHandlers.host.postMessage({ hand: \(hand), index: \(index), size: \(size), offset: \(offset), data: '\(data)' })"
    }

    /// A request that names a hand-over: the echo answers it when the shell delivers it.
    private func naming(_ hand: Int, from: String = "window") -> String {
        "\(from).webkit.messageHandlers.host.postMessage({ channel: 'link:sync', args: '[]', hand: \(hand) })"
    }

    private func expect(_ bridge: PageBridge, _ call: String, refused: Bool, _ what: String = "",
                        file: StaticString = #filePath, line: UInt = #line) async throws {
        let answer = try await refusal(bridge, call)
        XCTAssertEqual(answer, refused ? "refused: wrong shape" : "answered", "\(what) \(call)", file: file, line: line)
    }

    func testAPieceOutOfTurnIsRefusedAndItsHandOverDropped() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        // Whole, the hand-over goes with its request, once.
        try await expect(bridge, piece(1, size: 6), refused: false)
        try await expect(bridge, piece(1, size: 6, offset: 3), refused: false)
        try await expect(bridge, piece(1, 1, size: 3), refused: false)
        try await expect(bridge, naming(1), refused: false)
        try await expect(bridge, naming(1), refused: true, "a second time")
        // Each out of turn after a first piece that was taken; then nothing of the hand-over is left.
        for (what, wrong) in [
            ("a wrong offset", piece(2, size: 9, offset: 6)),
            ("the same again", piece(2, size: 9)),
            ("another size", piece(2, size: 12, offset: 3)),
            ("an array skipped", piece(2, 2, size: 3)),
            ("the next before the last is whole", piece(2, 1, size: 3)),
            ("past the size", piece(2, size: 9, offset: 3, data: "AAAAAAAAAAAA")),
            ("an empty piece", piece(2, size: 9, offset: 3, data: "")),
            ("no base64", piece(2, size: 9, offset: 3, data: "!!!!")),
            ("no offset", "window.webkit.messageHandlers.host.postMessage({ hand: 2, index: 0, size: 9, data: 'AAAA' })"),
        ] {
            try await expect(bridge, piece(2, size: 9), refused: false, what)
            try await expect(bridge, wrong, refused: true, what)
            try await expect(bridge, piece(2, size: 9, offset: 3), refused: true, "\(what): dropped")
        }
        for (what, wrong) in [
            ("a first piece past the start", piece(3, size: 6, offset: 3)),
            ("a first array that is not the first", piece(3, 1, size: 3)),
            ("an empty array", piece(3, size: 0, data: "")),
            ("a size below zero", piece(3, size: -1)),
        ] {
            try await expect(bridge, wrong, refused: true, what)
            try await expect(bridge, naming(3), refused: true, "\(what): nothing held")
        }
        // A request before its arrays are whole is refused, and they are dropped.
        try await expect(bridge, piece(4, size: 6), refused: false)
        try await expect(bridge, naming(4), refused: true, "not whole")
        try await expect(bridge, piece(4, size: 6, offset: 3), refused: true, "dropped")
    }

    func testWhatIsHeldStaysUnder300MiB() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        let most = 300 * 1_048_576
        try await expect(bridge, piece(1, size: most + 1), refused: true, "one array past it")
        try await expect(bridge, piece(1, size: 200 * 1_048_576), refused: false)
        try await expect(bridge, piece(2, size: 100 * 1_048_576 + 1), refused: true, "past it with another hand-over")
        try await expect(bridge, piece(2, size: 100 * 1_048_576), refused: false, "up to it")
        try await expect(bridge, piece(3, size: 1, data: "AA=="), refused: true, "full")
        // A refused one drops its own alone, which makes room again.
        try await expect(bridge, piece(2, size: 100 * 1_048_576), refused: true, "out of turn")
        try await expect(bridge, piece(3, size: 100 * 1_048_576), refused: false)
    }

    func testAFrameNeitherHandsOverNorTouchesWhatIsHeld() async throws {
        let pages = try PageFolder()
        try pages.write("index.html", "<!doctype html><meta charset=\"utf-8\"><iframe src=\"/frame.html\"></iframe>")
        try pages.write("frame.html", "<!doctype html><meta charset=\"utf-8\"><p>frame</p>")
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness, pages: pages.url, policy: "default-src 'self'")
        try await until("the frame", bridge, "return frames[0]?.document.querySelector('p') !== null")
        try await expect(bridge, piece(1, size: 6), refused: false)
        for call in [piece(1, size: 6, offset: 3, from: "frames[0]"), piece(2, size: 3, from: "frames[0]"), naming(1, from: "frames[0]")] {
            try await expect(bridge, call, refused: true)
        }
        // The main frame's hand-over is as it was.
        try await expect(bridge, piece(1, size: 6, offset: 3), refused: false)
        try await expect(bridge, naming(1), refused: false)
    }

    /// Both pages number their hand-overs from 1: one person's file is never the next one's (persons design, P3).
    func testTheViewARenewMakesFindsNoPieceTheOldOneHandedOver() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        try await expect(bridge, piece(1, size: 3), refused: false)
        try await renew(bridge)
        try await expect(bridge, naming(1), refused: true, "after a renew")
    }

    func testAPageThatLoadsAgainOrWhoseProcessEndsDropsTheHeldPieces() async throws {
        let harness = try shell(main: echo)
        let bridge = try await bridge(harness)
        try await until("the first load", bridge, "return (await window.host.appInfo()).includes('loaded 1')")
        try await expect(bridge, piece(1, size: 3), refused: false)
        bridge.page.load()
        try await until("the second load", bridge, "return (await window.host.appInfo()).split('loaded 1').length === 3")
        try await expect(bridge, naming(1), refused: true, "after a load")

        try await expect(bridge, piece(1, size: 3), refused: false)
        try await endProcess(of: bridge.page.webView)
        try await until("the page of a new process", bridge, "return typeof window.host === 'object' && (await window.host.appInfo()).includes('loaded 2')")
        try await expect(bridge, naming(1), refused: true, "after the process ended")
    }

    // MARK: the built main context

    /// The first screen of the pairing, which the page draws once it is told the link is unpaired.
    private func isShowing(_ bridge: PageBridge) async throws {
        try await until("the first screen", bridge, """
        return document.querySelector('.pd-pairing h1')?.textContent === 'Welcome to Pardner'
        """)
    }

    func testTheBuiltPageIsAnsweredAndToldTheLinksState() async throws {
        let harness = try shell(main: try Self.built().text("main.js"))
        let bridge = try await bridge(harness)
        try await isShowing(bridge)
        // A text typed in the field reaches the link, which reads it: its refusal comes back to the page.
        try await js(bridge, """
        const field = document.querySelector('.pd-pairing input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'not a text')
        field.dispatchEvent(new InputEvent('input', { bubbles: true }))
        """)
        try await js(bridge, "document.querySelector('.pd-pairing button[type=submit]').click()")
        try await until("the link's refusal", bridge, "return document.querySelector('.pd-pairing-error')?.textContent.startsWith('This is not a text from Pardner.') === true")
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
        try await endProcess(of: bridge.page.webView)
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
        try await eventually("the bridge and its view freed") { held == nil && view == nil }
        XCTAssertNil(held, "the bridge is held by its view's handler or callbacks")
        XCTAssertNil(view)
    }
}
