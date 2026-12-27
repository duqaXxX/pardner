import XCTest

/// `mainHost.system` over a system of the test's own: the general pasteboard and the browser of this
/// Mac are not touched.
final class SystemTests: XCTestCase {
    private final class Fake: PhoneSystem {
        let written = Recorder<String>()
        let opened = Recorder<String>()

        @MainActor func write(_ text: String) -> Bool {
            written.append(text)
            return text != "refused"
        }

        @MainActor func open(_ url: URL) async -> Bool {
            opened.append(url.absoluteString)
            return url.host() != "no.example"
        }

        /// The share sheet: open until the test closes it.
        let shared = Recorder<String>()
        @MainActor private var sheets: [CheckedContinuation<Void, Never>] = []
        /// What each scan ends in, in turn.
        @MainActor var scans: [Scan] = []

        nonisolated init() {}

        @MainActor func share(_ text: String) async {
            shared.append(text)
            await withCheckedContinuation { sheets.append($0) }
        }

        @MainActor func close() {
            for sheet in sheets { sheet.resume() }
            sheets = []
        }

        @MainActor func scanCode() async -> Scan {
            scans.removeFirst()
        }

        /// What iOS says of the notifications, and what was asked of it for them. A request is on screen until the test
        /// answers it.
        @MainActor var permission = NotificationPermission.notAsked
        let asked = Recorder<String>()
        @MainActor private var requests: [CheckedContinuation<Void, Never>] = []

        @MainActor func notificationPermission() async -> NotificationPermission { permission }

        @MainActor func requestNotifications() async {
            asked.append("request")
            await withCheckedContinuation { requests.append($0) }
        }

        @MainActor func answerRequest(_ answer: NotificationPermission) {
            permission = answer
            for request in requests { request.resume() }
            requests = []
        }

        @MainActor func registerForRemoteNotifications() { asked.append("register") }

        /// What iOS still shows, and each removal asked of it.
        @MainActor var delivered: [DeliveredNotification] = []
        let removed = Recorder<[String]>()

        @MainActor func deliveredNotifications() async -> [DeliveredNotification] { delivered }

        @MainActor func removeDeliveredNotifications(_ identifiers: [String]) { removed.append(identifiers) }
    }

    private static let notified = """
    var told = [];
    mainHost.onNotifications((n) => told.push(n.token ? { ...n, token: hex(n.token) } : n));
    """
    private static let app = ["environment": "sandbox", "topic": "io.example.app"]

    @MainActor
    func testTheMainContextHearsWhatIOSSaysOfTheNotificationsAndAsksItsRequest() async throws {
        let system = Fake()
        let harness = try Harness(system: system, push: PushInfo(folder: "/group/io.example.app/push", topic: "io.example.app"))
        let main = harness.context(.main)
        main.run(Self.notified)
        XCTAssertEqual(main.string("mainHost.info.pushFolder"), "/group/io.example.app/push")
        let told = { (at: Int) in main.value("told[\(at)]") as? [String: String] }
        let heard = { (count: Int) in try await eventually("\(count) told") { main.int("told.length") >= count } }

        await harness.shell.readNotifications()
        try await heard(1)
        XCTAssertEqual(told(0), ["is": "not-asked"])
        XCTAssertEqual(system.asked.all, [], "iOS is not asked before the main context says so")

        main.run("mainHost.system.askNotifications(); mainHost.system.askNotifications()")
        try await eventually("the request") { system.asked.all == ["request"] }
        await harness.shell.askNotifications()
        XCTAssertEqual(system.asked.all, ["request"], "one request at a time")
        system.answerRequest(.allowed)
        try await heard(2)
        XCTAssertEqual(told(1), Self.app.merging(["is": "allowed"]) { a, _ in a })
        XCTAssertEqual(system.asked.all, ["request", "register"])

        await harness.shell.registered(deviceToken: Data([1, 0xfe]))
        try await heard(3)
        XCTAssertEqual(told(2), Self.app.merging(["is": "allowed", "token": "01fe"]) { a, _ in a })
        XCTAssertEqual(system.asked.all, ["request", "register"], "a token that came is not asked again")

        system.permission = .refused
        await harness.shell.readNotifications()
        try await heard(4)
        XCTAssertEqual(told(3), ["is": "refused"])
        XCTAssertEqual(system.asked.all, ["request", "register"])
    }

    /// The app was not active, so iOS showed nothing. Told at once, the main context would ask again, and so on without
    /// end: the next `.active` tells it.
    @MainActor
    func testARequestIOSDidNotAnswerIsToldAtTheNextActive() async throws {
        let system = Fake()
        let harness = try Harness(system: system, push: PushInfo(folder: "/group/io.example.app/push", topic: "io.example.app"))
        let main = harness.context(.main)
        main.run(Self.notified)
        let request = Task { await harness.shell.askNotifications() }
        try await eventually("the request") { system.asked.all == ["request"] }
        system.answerRequest(.notAsked)
        await request.value
        // Behind whatever was submitted before it.
        XCTAssertEqual(main.int("told.length"), 0)
        await harness.shell.readNotifications()
        try await eventually("the next active tells it") { main.int("told.length") == 1 }
    }

    /// Design 4, `no-group`: nothing is asked, registered or told.
    @MainActor
    func testWithNoAppGroupNothingIsAskedOfIOS() async throws {
        let system = Fake()
        system.permission = .allowed
        let harness = try Harness(system: system)
        let main = harness.context(.main)
        main.run(Self.notified)
        XCTAssertTrue(main.bool("mainHost.info.pushFolder === undefined"))
        await harness.shell.readNotifications()
        await harness.shell.askNotifications()
        await harness.shell.registered(deviceToken: Data([1]))
        XCTAssertEqual(main.int("told.length"), 0)
        XCTAssertEqual(system.asked.all, [])
    }

    /// Only a notification that carries an envelope is one the main context can tell apart (push design 10).
    func testADeliveredNotificationIsReadByItsEnvelopeAlone() {
        let read = { (userInfo: [AnyHashable: Any]) in DeliveredNotification(identifier: "one", userInfo: userInfo) }
        XCTAssertEqual(read(["envelope": "AQL+", "aps": [:] as [String: Any]]), DeliveredNotification(identifier: "one", envelope: Data([1, 2, 0xfe])))
        XCTAssertNil(read([:]))
        XCTAssertNil(read(["envelope": 7]))
        XCTAssertNil(read(["envelope": "not base64!"]))
    }

    @MainActor
    func testTheShownNotificationsReachTheMainContextAndItsRemovalReachesTheSystem() async throws {
        let system = Fake()
        system.delivered = [
            DeliveredNotification(identifier: "one", envelope: Data([1, 2])),
            DeliveredNotification(identifier: "two \u{2603}", envelope: Data()),
        ]
        let main = try Harness(system: system).context(.main)
        main.run("var shown; mainHost.system.delivered((all) => { shown = all.map((n) => n.identifier + ' ' + hex(n.envelope)); });")
        XCTAssertTrue(main.bool("shown === undefined"), "no answer comes during the call")
        try await eventually("the answer") { main.bool("shown !== undefined") }
        XCTAssertEqual(main.strings("shown"), ["one 0102", "two \u{2603} "])
        main.run("mainHost.system.removeDelivered(['one', 'two \\u2603']); mainHost.system.removeDelivered([])")
        try await eventually("the removals") { system.removed.all.count == 2 }
        XCTAssertEqual(Set(system.removed.all), [["one", "two \u{2603}"], []])
        XCTAssertEqual(main.string("thrown(() => mainHost.system.removeDelivered(['one', 2]))"), "Error")
    }

    func testATapOnANotificationReachesTheMainContextWithItsEnvelope() throws {
        let harness = try Harness()
        let main = harness.context(.main)
        main.run("mainHost.onTap((envelope) => events.push(hex(envelope)))")
        harness.shell.tapped(envelope: Data([3, 0xff]))
        main.until("events.length === 1")
        XCTAssertEqual(main.strings("events"), ["03ff"])
    }

    /// iOS shows nothing of a notification whose thread the main context says is on screen.
    @MainActor
    func testTheMainContextSaysWhetherTheThreadOfANotificationIsOnScreen() async throws {
        let harness = try Harness()
        let main = harness.context(.main)
        var shown = await harness.shell.shows(thread: "a/b/c")
        XCTAssertFalse(shown, "no listener yet")
        main.run("mainHost.onPresent((thread) => { events.push(thread); return thread === 'a/b/c'; })")
        shown = await harness.shell.shows(thread: "a/b/c")
        XCTAssertTrue(shown)
        shown = await harness.shell.shows(thread: "a/b/d")
        XCTAssertFalse(shown)
        XCTAssertEqual(main.strings("events"), ["a/b/c", "a/b/d"])
        main.end()
        shown = await harness.shell.shows(thread: "a/b/c")
        XCTAssertFalse(shown, "an ended context says nothing")
    }

    private func context(_ system: Fake) throws -> TestContext {
        let context = try Harness(system: system).context(.main)
        context.run("var answers = []; var say = (name) => (ok) => answers.push(name + ' ' + ok);")
        return context
    }

    private func answers(_ context: TestContext, _ count: Int) -> [String] {
        // The answer comes from the main queue, which a test on it must let run.
        let limit = Date().addingTimeInterval(20)
        while context.int("answers.length") < count && Date() < limit { RunLoop.main.run(until: Date().addingTimeInterval(0.005)) }
        return context.strings("answers.slice().sort()")
    }

    func testTheTextAndAnAddressReachTheSystemAndEachAnswersLater() throws {
        let system = Fake()
        let context = try context(system)
        context.run("""
        mainHost.system.writeText("a \\u2603", say("text"));
        mainHost.system.writeText("refused", say("refusedText"));
        mainHost.system.openExternal("https://example.com/a b", say("open"));
        mainHost.system.openExternal("https://no.example/", say("closed"));
        mainHost.system.openExternal("tel:1", say("tel"));
        answers.push("first");
        """)
        XCTAssertEqual(context.string("answers[0]"), "first", "no answer comes during the call")
        XCTAssertEqual(answers(context, 6), ["closed false", "first", "open true", "refusedText false", "tel false", "text true"])
        XCTAssertEqual(system.written.all, ["a \u{2603}", "refused"])
        XCTAssertEqual(system.opened.all.sorted(), ["https://example.com/a%20b", "https://no.example/"])
    }

    func testALinkOfHttpAndHttpsAloneIsOneToOpen() throws {
        let context = try context(Fake())
        let checked = { (url: String) in context.string("String(mainHost.system.checkedLink(\(quoted(url))))") }
        XCTAssertEqual(checked("https://example.com/a?b=1#c"), "https://example.com/a?b=1#c")
        XCTAssertEqual(checked("HTTP://example.com:8080/"), "HTTP://example.com:8080/")
        XCTAssertEqual(checked("https://ex\u{e4}mple.com/\u{2603}"), "https://xn--exmple-cua.com/%E2%98%83")
        for url in ["", " ", "example.com", "/a", "https:", "https://", "https:///a", "javascript:alert(1)", "file:///etc/hosts",
                    "tel:+1", "app://phone/", "data:text/html,x", "https://\n", "https://\u{e8}%2ebank.com/x", "https://a\u{ff05}2ebank.com/x"] {
            XCTAssertEqual(checked(url), "undefined", url)
        }
    }

    /// As Foundation writes each, with every `%XX` of the address kept when something else of it is escaped.
    func testAnEscapeOfAnAddressIsNotEscapedAgain() throws {
        let context = try context(Fake())
        let checked = { (url: String) in context.string("String(mainHost.system.checkedLink(\(quoted(url))))") }
        for (url, written) in [
            ("https://example.com/a%20b c", "https://example.com/a%20b%20c"),
            ("https://it.wikipedia.org/wiki/Perch%C3%A9_\u{e8}", "https://it.wikipedia.org/wiki/Perch%C3%A9_%C3%A8"),
            ("https://ex\u{e4}mple.com/a%2f b?q=%3D|#c%23 d", "https://xn--exmple-cua.com/a%2f%20b?q=%3D%7C#c%23%20d"),
            ("https://example.com?q=%26 x", "https://example.com?q=%26%20x"),
            // A `%` that starts no escape is a character to escape, and so is a second `#`.
            ("https://example.com/100% %2 %zz %20", "https://example.com/100%25%20%252%20%25zz%20%20"),
            ("https://example.com/a#b#c%20", "https://example.com/a#b%23c%20"),
            ("https://example.com/\u{301}%20 ", "https://example.com/%CC%81%20%20"),
            ("https://example.com/@me", "https://example.com/@me"),
        ] {
            XCTAssertEqual(checked(url), written, url)
        }
    }

    /// The page's own filter refuses them too: Foundation and the Mac read a backslash as different
    /// hosts, and a user part shows one host before the one that is opened.
    func testABackslashAndAUserPartAreNotOpened() throws {
        let context = try context(Fake())
        let checked = { (url: String) in context.string("String(mainHost.system.checkedLink(\(quoted(url))))") }
        for url in ["https://a.example\\@b.example/", "https://a.example\\.b.example/", "https://example.com/a\\b", "https:\\\\example.com",
                    "https://user@example.com/", "https://u:p@example.com/", "https://@example.com/", "https://:@example.com/"] {
            XCTAssertEqual(checked(url), "undefined", url)
        }
    }

    /// Lets the main queue run until `done` holds: the sheet and the scanner are the main actor's.
    private func wait(_ done: () -> Bool, file: StaticString = #filePath, line: UInt = #line) {
        let limit = Date().addingTimeInterval(20)
        while !done() && Date() < limit { RunLoop.main.run(until: Date().addingTimeInterval(0.005)) }
        XCTAssertTrue(done(), file: file, line: line)
    }

    func testTheShareSheetIsGivenTheTextAndAnsweredOnceItClosed() throws {
        let system = Fake()
        let context = try context(system)
        context.run("mainHost.system.share('ab \\u2603', () => answers.push('closed')); answers.push('first')")
        wait { !system.shared.all.isEmpty }
        XCTAssertEqual(system.shared.all, ["ab \u{2603}"])
        context.shell.sync {} // nothing of the answer waits for its turn
        XCTAssertEqual(context.strings("answers"), ["first"], "the sheet is still open")
        MainActor.assumeIsolated { system.close() }
        wait { context.int("answers.length") == 2 }
        XCTAssertEqual(context.strings("answers"), ["first", "closed"])
    }

    func testEachOutcomeOfAScanReachesTheScript() throws {
        let system = Fake()
        MainActor.assumeIsolated {
            system.scans = [.scanned("{\"v\":1} \u{2603}\0"), .scanned(""), .cancelled, .denied, .unavailable]
        }
        let context = try context(system)
        context.run("var scans = []; for (let i = 0; i < 5; i++) mainHost.system.scanCode((scan) => scans.push(JSON.stringify(scan)));")
        XCTAssertEqual(context.int("scans.length"), 0, "no answer comes during the call")
        wait { context.int("scans.length") == 5 }
        XCTAssertEqual(context.strings("scans.slice().sort()"), [
            #"{"is":"cancelled"}"#, #"{"is":"denied"}"#, #"{"is":"scanned","text":""}"#,
            "{\"is\":\"scanned\",\"text\":\"{\\\"v\\\":1} \u{2603}\\u0000\"}", #"{"is":"unavailable"}"#,
        ])
    }

    func testAShellWithNoSystemCannotScanAndSharesNothing() throws {
        let context = try Harness().context(.main)
        context.run("var said = []; mainHost.system.scanCode((scan) => said.push(scan.is)); mainHost.system.share('x', () => said.push('closed'));")
        wait { context.int("said.length") == 2 }
        XCTAssertEqual(context.strings("said.slice().sort()"), ["closed", "unavailable"])
    }

    func testAnEndedContextIsNotAnswered() throws {
        let system = Fake()
        let context = try context(system)
        context.run("mainHost.system.writeText('a', say('text'))")
        context.end()
        let limit = Date().addingTimeInterval(20)
        while system.written.all.isEmpty && Date() < limit { RunLoop.main.run(until: Date().addingTimeInterval(0.005)) }
        context.shell.sync {} // the answer's turn on the contexts' thread has run
        XCTAssertEqual(system.written.all, ["a"])
    }
}
