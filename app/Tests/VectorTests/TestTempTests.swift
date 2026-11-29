// `TestTemp.base`: the run's `TMPDIR` when the runner set one, Foundation's when not.
import Foundation
import XCTest

final class TestTempTests: XCTestCase {
    /// Runs `body` with `TMPDIR` set to `value` (unset for nil), then puts the old value back.
    private func withTmpdir(_ value: String?, _ body: () -> Void) {
        let old = ProcessInfo.processInfo.environment["TMPDIR"]
        if let value { setenv("TMPDIR", value, 1) } else { unsetenv("TMPDIR") }
        defer { if let old { setenv("TMPDIR", old, 1) } else { unsetenv("TMPDIR") } }
        body()
    }

    /// The fallback is Foundation's folder; the Node guard keeps that API out of every test file, so it is
    /// checked by what it must be: a folder that exists.
    private func isDirectory(_ url: URL) -> Bool {
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) && isDir.boolValue
    }

    func testTheBaseIsTheRunnersTmpdir() {
        withTmpdir("/tmp/pt-abc123") {
            XCTAssertEqual(TestTemp.base.path, "/tmp/pt-abc123")
        }
    }

    func testTheBaseFallsBackToFoundationsWhenTmpdirIsUnset() {
        withTmpdir(nil) { XCTAssertTrue(isDirectory(TestTemp.base)) }
    }

    func testTheBaseFallsBackToFoundationsWhenTmpdirIsEmpty() {
        withTmpdir("") { XCTAssertTrue(isDirectory(TestTemp.base)) }
    }
}
