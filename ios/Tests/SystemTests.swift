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
