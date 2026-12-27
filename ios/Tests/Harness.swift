import CryptoKit
import Foundation
import JavaScriptCore
import WebKit
import XCTest

/// A shell with a data folder of its own, a recorded log and a path source the test drives.
final class Harness {
    let dir: String
    let shell: Shell
    let words = Recorder<String>()
    let mainFaults = Recorder<Bool>()
    let paths = FakePaths()

    init(enclave: (any EnclaveBackend)? = nil, flush: DiskFlush? = nil, scripts: ShellScripts? = nil, system: (any PhoneSystem)? = nil, scans: Bool = false, push: PushInfo? = nil) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-ios-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        dir = folder.resolvingSymlinksInPath().path
        var seams = ShellSeams()
        if let enclave { seams.enclave = enclave }
        if let flush { seams.flush = flush }
        if let system { seams.system = system }
        let words = words
        seams.log = { words.append($0) }
        let mainFaults = mainFaults
        seams.mainFault = { mainFaults.append(true) }
        seams.paths = paths
        let info = AppInfo(data: dir, set: "dev", version: "1.2.3", build: "7", deviceName: "iPhone", scans: scans, push: push)
        shell = Shell(info: info, scripts: scripts, seams: seams)
        shell.start()
    }

    deinit {
        shell.stop()
        try? FileManager.default.removeItem(atPath: dir)
    }

    func path(_ name: String) -> String { dir + "/" + name }

    /// A context of its own with `linkHost` or `mainHost`, and the test helpers, but no script.
    func context(_ kind: ContextKind = .link) -> TestContext {
        let host = shell.sync { [shell] in shell.makeContext(kind) }
        let context = TestContext(harness: self, shell: shell, host: host)
        context.run(testHelpers)
        context.run("var dir = \(quoted(dir))")
        return context
    }
}

/// The hex of `data`'s SHA-256, as `hex` of `testHelpers` writes a script's.
func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

let testHelpers = """
var events = [];
var hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
var unhex = (s) => { const o = new Uint8Array(s.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16); return o; };
var ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
var thrown = (body) => { try { body(); return "no throw"; } catch (e) { return e instanceof Error ? "Error" : typeof e; } };
"""

/// A JavaScript literal of `text`.
func quoted(_ text: String) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: text, options: .fragmentsAllowed), as: UTF8.self)
}

/// One context, driven from the test's thread: every evaluation runs on the contexts' thread.
struct TestContext {
    /// Held, or the shell of a harness made for one context would stop under it.
    let harness: Harness
    let shell: Shell
    let host: ContextHost

    /// Runs `script` as one entry; a throw fails the test.
    func run(_ script: String, file: StaticString = #filePath, line: UInt = #line) {
        let failure = shell.sync { [host] () -> String? in
            var failure: String?
            host.enter {
                let value = host.context?.evaluateScript("(function () { try { (0, eval)(\(quoted(script))); return null; } catch (e) { return String(e && e.stack ? e.message : e); } })()")
                if let value, !value.isNull { failure = value.toString() }
            }
            return failure
        }
        if let failure { XCTFail("script threw: \(failure)", file: file, line: line) }
    }

    /// The JSON form of `expression`, as Foundation reads it; a throw fails the test.
    func value(_ expression: String, file: StaticString = #filePath, line: UInt = #line) -> Any {
        let text = shell.sync { [host] () -> String in
            var text = "{}"
            host.enter {
                text = host.context?.evaluateScript("JSON.stringify((function () { try { return { v: (\(expression)) }; } catch (e) { return { t: String(e.message) }; } })())")?.toString() ?? "{}"
            }
            return text
        }
        let object = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
        if let thrown = object["t"] { XCTFail("\(expression) threw: \(thrown)", file: file, line: line) }
        return object["v"] ?? NSNull()
    }

    func string(_ expression: String, file: StaticString = #filePath, line: UInt = #line) -> String {
        value(expression, file: file, line: line) as? String ?? "<not a string>"
    }

    func bool(_ expression: String, file: StaticString = #filePath, line: UInt = #line) -> Bool {
        value(expression, file: file, line: line) as? Bool ?? false
    }

    func int(_ expression: String, file: StaticString = #filePath, line: UInt = #line) -> Int {
        value(expression, file: file, line: line) as? Int ?? Int.min
    }

    func strings(_ expression: String, file: StaticString = #filePath, line: UInt = #line) -> [String] {
        value(expression, file: file, line: line) as? [String] ?? []
    }

    /// Waits for `expression` to be true; the limit is generous, the check is on the event.
    func until(_ expression: String, file: StaticString = #filePath, line: UInt = #line) {
        waitUntil(file: file, line: line, expression) { bool(expression) }
    }

    func end() { shell.sync { [host] in host.end() } }
}

func waitUntil(file: StaticString = #filePath, line: UInt = #line, _ what: String = "condition", _ condition: () -> Bool) {
    let limit = Date().addingTimeInterval(20)
    while !condition() {
        if Date() > limit { return XCTFail("timed out waiting for \(what)", file: file, line: line) }
        Thread.sleep(forTimeInterval: 0.005)
    }
}

/// `waitUntil` for the main actor, which a sleep of the thread would hold: the condition, or what makes it true, runs there.
@MainActor
func eventually(_ what: String, seconds: Double = 20, file: StaticString = #filePath, line: UInt = #line,
                _ condition: () async -> Bool) async throws {
    let limit = Date().addingTimeInterval(seconds)
    while !(await condition()) {
        if Date() > limit { return XCTFail("timed out waiting for \(what)", file: file, line: line) }
        try await Task.sleep(for: .milliseconds(20))
    }
}

/// Ends the process of the view's page as a crash does, once it has one.
@MainActor
func endProcess(of web: WKWebView, file: StaticString = #filePath, line: UInt = #line) async throws {
    XCTAssertTrue(web.responds(to: NSSelectorFromString("_webProcessIdentifier")), file: file, line: line)
    let process = { web.value(forKey: "_webProcessIdentifier") as? Int32 ?? 0 }
    try await eventually("a process", file: file, line: line) { process() > 0 }
    // Never 0, which would end the whole process group of the tests.
    guard process() > 0 else { return }
    XCTAssertNotEqual(process(), getpid(), file: file, line: line)
    kill(process(), SIGKILL)
}

/// Values appended from any thread.
final class Recorder<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [Value] = []
    func append(_ value: Value) { lock.withLock { stored.append(value) } }
    var all: [Value] { lock.withLock { stored } }
}

/// A path monitor the test feeds by hand.
final class FakePaths: PathSource, @unchecked Sendable {
    private let lock = NSLock()
    private var updates: [Int: @Sendable (Bool) -> Void] = [:]
    private var next = 0

    func start(_ update: @escaping @Sendable (Bool) -> Void) -> @Sendable () -> Void {
        let id = lock.withLock { next += 1; updates[next] = update; return next }
        return { [weak self] in self?.lock.withLock { self?.updates[id] = nil } }
    }

    var watching: Int { lock.withLock { updates.count } }
    func path(satisfied: Bool) {
        for update in lock.withLock({ Array(updates.values) }) { update(satisfied) }
    }
}

enum Repository {
    /// The checkout whose vectors, scripts and `src/` the tests read.
    static let root: String = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().path

    static let support = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("test-support").path

    static func text(_ path: String) throws -> String {
        try String(contentsOfFile: root + "/" + path, encoding: .utf8)
    }

    static func json(_ path: String) throws -> [String: Any] {
        let data = try Data(contentsOf: URL(fileURLWithPath: root + "/" + path))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// Runs a Node script of the repository under a time limit; a failure throws what it said.
    static func runNode(_ arguments: [String]) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: try node())
        process.arguments = arguments
        let errors = Pipe()
        process.standardError = errors
        process.standardOutput = errors
        try process.run()
        let watchdog = DispatchWorkItem { process.terminate() }
        DispatchQueue.global().asyncAfter(deadline: .now() + 120, execute: watchdog)
        let said = String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        watchdog.cancel()
        guard process.terminationStatus == 0 else { throw NSError(domain: "node", code: Int(process.terminationStatus), userInfo: [NSLocalizedDescriptionKey: said]) }
    }

    /// The Node `PARDNER_NODE` names, else the project's own; no other.
    static func node() throws -> String {
        let node = ProcessInfo.processInfo.environment["PARDNER_NODE"] ?? NSHomeDirectory() + "/.local/share/pardner-node/bin/node"
        return try XCTUnwrap(FileManager.default.isExecutableFile(atPath: node) ? node : nil, "no node at \(node): set PARDNER_NODE")
    }
}
