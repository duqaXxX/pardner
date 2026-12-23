import WebKit
import XCTest

/// `app://phone/` (design M4): what the handler serves of its folder, and what it refuses.
@MainActor
final class PageSchemeTests: XCTestCase {
    private var pages: PageFolder!
    private var scheme: PageScheme!
    private var view: WKWebView!
    private let policy = "default-src 'none'"

    override func setUp() async throws {
        pages = try PageFolder()
        scheme = PageScheme(folder: pages.url, policy: policy)
        view = WKWebView()
    }

    private func ask(_ url: String, method: String? = nil, file: StaticString = #filePath, line: UInt = #line) throws -> SchemeTask {
        var request = URLRequest(url: try XCTUnwrap(URL(string: url), url, file: file, line: line))
        if let method { request.httpMethod = method }
        let task = SchemeTask(request)
        scheme.webView(view, start: task)
        XCTAssertTrue(task.finished, url, file: file, line: line)
        return task
    }

    private func assertRefused(_ url: String, method: String? = nil, file: StaticString = #filePath, line: UInt = #line) throws {
        let task = try ask(url, method: method, file: file, line: line)
        XCTAssertEqual(task.response?.statusCode, 404, url, file: file, line: line)
        XCTAssertEqual(task.body, Data(), url, file: file, line: line)
        assertHeaders(task, type: "text/plain", file: file, line: line)
    }

    private func assertHeaders(_ task: SchemeTask, type: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(task.header("content-type"), type, file: file, line: line)
        XCTAssertEqual(task.header("content-security-policy"), policy, file: file, line: line)
        XCTAssertEqual(task.header("cache-control"), "no-store", file: file, line: line)
        XCTAssertEqual(task.header("x-content-type-options"), "nosniff", file: file, line: line)
    }

    private func assertServed(_ url: String, _ text: String, type: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let task = try ask(url, file: file, line: line)
        XCTAssertEqual(task.response?.statusCode, 200, url, file: file, line: line)
        XCTAssertEqual(String(decoding: task.body, as: UTF8.self), text, url, file: file, line: line)
        assertHeaders(task, type: type, file: file, line: line)
    }

    func testAFileIsServedWithItsHeaders() throws {
        try pages.write("index.html", "<p>home</p>")
        try pages.write("assets/index-Bx1_9.js", "1")
        try assertServed("app://phone/", "<p>home</p>", type: "text/html; charset=utf-8")
        try assertServed("app://phone/index.html", "<p>home</p>", type: "text/html; charset=utf-8")
        try assertServed("app://phone/assets/index-Bx1_9.js", "1", type: "text/javascript; charset=utf-8")
        try assertServed("app://phone/assets/index-Bx1_9.js?v=1#top", "1", type: "text/javascript; charset=utf-8")
    }

    func testAFolderWithASlashIsItsIndex() throws {
        try pages.write("sub/index.html", "sub")
        try assertServed("app://phone/sub/", "sub", type: "text/html; charset=utf-8")
        try assertRefused("app://phone/sub")
    }

    /// The `TYPES` of `desktop/main/scheme.ts`, which lists what a Vite build emits, read from that
    /// file so that the two cannot drift.
    private func desktopTypes() throws -> [String: String] {
        let source = try Repository.text("desktop/main/scheme.ts")
        let list = try XCTUnwrap(source.firstMatch(of: /const TYPES: Record<string, string> = \{([^}]*)\};/)).1
        let entries = list.matches(of: /"\.([a-z0-9]+)": "([^"]+)"/).map { (String($0.1), String($0.2)) }
        // Every entry of the list is read: one written another way is not passed over.
        let lines = list.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("//") }
        XCTAssertEqual(entries.count, lines.count)
        XCTAssertFalse(entries.isEmpty)
        return Dictionary(uniqueKeysWithValues: entries)
    }

    func testEveryTypeABuildEmits() throws {
        let types = try desktopTypes()
        XCTAssertEqual(PageScheme.types, types)
        for (ext, type) in types {
            try pages.write("a.\(ext)", ext)
            try assertServed("app://phone/a.\(ext)", ext, type: type)
        }
    }

    func testAnEmptyFileAndNamesWithSpacesDotsAndOtherScripts() throws {
        try pages.write("empty.js", "")
        try assertServed("app://phone/empty.js", "", type: "text/javascript; charset=utf-8")
        try pages.write("my folder.v2/caf\u{e9} \u{65e5}\u{672c}.min.js", "n")
        try assertServed("app://phone/my%20folder.v2/caf%C3%A9%20%E6%97%A5%E6%9C%AC.min.js", "n", type: "text/javascript; charset=utf-8")
        try pages.write("..a.js", "two dots")
        try assertServed("app://phone/..a.js", "two dots", type: "text/javascript; charset=utf-8")
    }

    func testWhatIsNoFileOfAServedTypeIsRefused() throws {
        try pages.write("notes.txt", "t")
        try pages.write("A.JS", "upper")
        try pages.write("plain", "p")
        try pages.write(".js", "no stem")
        try FileManager.default.createDirectory(atPath: pages.path + "/folder.js", withIntermediateDirectories: true)
        for url in ["app://phone/", "app://phone", "app://phone/missing.js", "app://phone/notes.txt", "app://phone/A.JS",
                    "app://phone/plain", "app://phone/.js", "app://phone/folder.js", "app://phone/\(String(repeating: "a", count: 3000)).js"] {
            try assertRefused(url)
        }
    }

    /// `secret.js` is beside the folder, of a served type: containment alone keeps it in.
    func testNoPathLeavesTheFolder() throws {
        try pages.write("a/b.js", "b")
        try pages.write("index.html", "home")
        try pages.writeOutside("secret.js", "secret")
        // Inside `a/`, so that only the look at the decoded name's bytes refuses the escaped slash.
        try pages.write("a/\u{301}.js", "mark")
        let outside = pages.outside + "/secret.js"
        XCTAssertTrue(FileManager.default.fileExists(atPath: outside))
        let escaped = outside.replacingOccurrences(of: "/", with: "%2F")
        for path in [
            "/../secret.js", "/a/../../secret.js", "/%2e%2e/secret.js", "/%2E%2E/secret.js", "/.%2e/secret.js",
            "/..%2Fsecret.js", "/%2e%2e%2fsecret.js", "/a%2F..%2F..%2Fsecret.js",
            // A slash that a combining mark joins to one character is still a slash to the file system.
            "/a%2F%CC%81.js",
            "/" + outside, "/" + escaped, "/%2F" + escaped,
            // A dot segment or an empty one that would stay inside is refused too.
            "/a/./b.js", "/a/%2e/b.js", "/a//b.js", "//a/b.js", "/a/../a/b.js", "/a%2Fb.js",
            "/a/b.js%00.html", "/%ff.js",
        ] {
            try assertRefused("app://phone" + path)
        }
        try assertServed("app://phone/a/%CC%81.js", "mark", type: "text/javascript; charset=utf-8")
    }

    func testALinkStaysInsideTheFolderOrIsRefused() throws {
        try pages.write("real.js", "real")
        try pages.writeOutside("secret.js", "secret")
        try pages.writeOutside("more/deep.js", "deep")
        let files = FileManager.default
        try files.createSymbolicLink(atPath: pages.path + "/inside.js", withDestinationPath: pages.path + "/real.js")
        try files.createSymbolicLink(atPath: pages.path + "/out.js", withDestinationPath: pages.outside + "/secret.js")
        try files.createSymbolicLink(atPath: pages.path + "/relative.js", withDestinationPath: "../secret.js")
        try files.createSymbolicLink(atPath: pages.path + "/out", withDestinationPath: pages.outside + "/more")
        try assertServed("app://phone/inside.js", "real", type: "text/javascript; charset=utf-8")
        for url in ["app://phone/out.js", "app://phone/relative.js", "app://phone/out/deep.js"] { try assertRefused(url) }
    }

    /// A folder whose name starts with the served folder's is not inside it.
    func testABrotherOfTheFolderIsOutside() throws {
        try pages.writeOutside("pages-old/x.js", "old")
        try FileManager.default.createSymbolicLink(atPath: pages.path + "/x.js", withDestinationPath: pages.outside + "/pages-old/x.js")
        try assertRefused("app://phone/x.js")
    }

    func testAnotherHostOrSchemeIsRefused() throws {
        try pages.write("a.js", "a")
        for url in ["app://other/a.js", "app://PHONE/a.js", "app://phone.example/a.js", "app://phone:80/a.js",
                    "app://user@phone/a.js", "app://:secret@phone/a.js", "app:///a.js", "app:a.js", "other://phone/a.js"] {
            try assertRefused(url)
        }
    }

    func testAMethodOtherThanGetIsRefused() throws {
        try pages.write("a.js", "a")
        for method in ["POST", "PUT", "DELETE", "HEAD", "OPTIONS", "PATCH"] { try assertRefused("app://phone/a.js", method: method) }
        let task = try ask("app://phone/a.js", method: "GET")
        XCTAssertEqual(task.response?.statusCode, 200)
    }

    func testAMissingFolderServesNothing() throws {
        scheme = PageScheme(folder: pages.url.appendingPathComponent("absent"), policy: policy)
        try assertRefused("app://phone/")
    }
}

/// A folder of pages with a folder around it, for what lies outside.
final class PageFolder {
    /// As the system spells it: under `/var`, a link to `/private/var`.
    let outside: String
    let path: String
    var url: URL { URL(fileURLWithPath: path, isDirectory: true) }

    init() throws {
        outside = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-pages-\(UUID().uuidString)").path
        path = outside + "/pages"
        try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(atPath: outside) }

    func write(_ name: String, _ text: String) throws { try put(path + "/" + name, Data(text.utf8)) }
    func write(_ name: String, _ data: Data) throws { try put(path + "/" + name, data) }
    func writeOutside(_ name: String, _ text: String) throws { try put(outside + "/" + name, Data(text.utf8)) }

    private func put(_ file: String, _ data: Data) throws {
        let url = URL(fileURLWithPath: file)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url)
    }
}

/// What a handler answered to one request.
final class SchemeTask: NSObject, WKURLSchemeTask {
    let request: URLRequest
    private(set) var response: HTTPURLResponse?
    private(set) var body = Data()
    private(set) var finished = false

    init(_ request: URLRequest) { self.request = request }

    func header(_ name: String) -> String? { response?.value(forHTTPHeaderField: name) }
    func didReceive(_ response: URLResponse) { self.response = response as? HTTPURLResponse }
    func didReceive(_ data: Data) { body.append(data) }
    func didFinish() { finished = true }
    func didFailWithError(_ error: any Error) {}
}
