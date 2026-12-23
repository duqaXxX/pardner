import XCTest

/// What the app reads of its `built` folder at its start, and the word an empty screen is logged by.
final class BuiltFilesTests: XCTestCase {
    private func fault<T>(_ read: () throws(StartFault) -> T) -> StartFault? {
        do throws(StartFault) {
            _ = try read()
            return nil
        } catch {
            return error
        }
    }

    func testEachMissingOrEmptyPartIsNamed() throws {
        XCTAssertEqual(fault { () throws(StartFault) in try BuiltFiles.scripts(nil) }, .build)
        let folder = try PageFolder()
        let built = folder.url
        let scripts = { [self] in fault { () throws(StartFault) in try BuiltFiles.scripts(built) } }
        let pages = { [self] in fault { () throws(StartFault) in try BuiltFiles.pages(built) } }
        XCTAssertEqual(scripts(), .scripts)
        try folder.write("main.js", "m")
        try folder.write("link.js", "")
        XCTAssertEqual(scripts(), .scripts)
        try folder.write("link.js", "l")
        XCTAssertNil(scripts())
        XCTAssertEqual(try BuiltFiles.scripts(built).link, "l")

        try folder.write("bridge.js", "b")
        try folder.write("policy.txt", "default-src 'self'")
        XCTAssertEqual(pages(), .pages, "no page")
        try FileManager.default.createDirectory(at: built.appendingPathComponent("pages"), withIntermediateDirectories: true)
        try folder.write("pages/index.html", "<!doctype html>")
        XCTAssertNil(pages())
        XCTAssertEqual(try BuiltFiles.pages(built).script, "b")
        try folder.write("policy.txt", "")
        XCTAssertEqual(pages(), .pages)
    }
}
