// Test-only: where a test makes its scratch folders. The ScreensTests target sees only its own folder, so it
// keeps this copy of `Tests/Support/TestTemp.swift`; `test/github/run-tests.test.ts` lets a file of this name be.
import Foundation

enum TestTemp {
    /// The temp folder a test makes its scratch folders in: `TMPDIR` when the suite's runner set one
    /// (.github/scripts/run-tests.mjs, which fails the run on a `pardner-*` entry left there), else
    /// Foundation's. Foundation's own `temporaryDirectory` ignores `TMPDIR` on macOS, so a folder made
    /// there would escape the runner's check.
    static var base: URL {
        if let path = ProcessInfo.processInfo.environment["TMPDIR"], !path.isEmpty {
            return URL(fileURLWithPath: path, isDirectory: true)
        }
        return FileManager.default.temporaryDirectory
    }
}
