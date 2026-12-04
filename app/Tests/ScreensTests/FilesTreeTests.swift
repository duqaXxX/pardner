// The rules of the Files panel's content (files and GitHub panels design, section 5): the blob's JSON, the tree built from its paths, the filter, the words
// and the path a reference carries. Plain values: no window.
import Foundation
@testable import Screens
import XCTest

final class FilesTreeTests: XCTestCase {
    private func entry(_ path: String, size: Int = 1, changed: Bool = false) -> FilesList.Entry { FilesList.Entry(path: path, size: size, changed: changed) }

    private func tree(_ paths: String...) -> FileTree { FileTree(paths.map { entry($0) }) }

    private func shape(_ rows: [FileTree.Row]) -> [String] {
        rows.map { row in
            let mark: String
            switch row.kind {
            case .folder(let open): mark = open ? "v" : ">"
            case .file: mark = "-"
            }
            return String(repeating: " ", count: row.depth) + mark + row.name
        }
    }

    // MARK: the blob

    func testTheBlobOfTheDesignDecodes() throws {
        let json = #"{"folder":"/work/demo","repository":"o/demo","branch":"main","partial":false,"scope":"thread","entries":[{"path":"a/b.txt","size":412,"changed":true}]}"#
        let (list, tree) = try XCTUnwrap(FilesList.read(Data(json.utf8)))
        XCTAssertEqual([list.folder, list.repository, list.branch, list.scope], ["/work/demo", "o/demo", "main", "thread"])
        XCTAssertFalse(list.partial)
        XCTAssertEqual(list.entries, [entry("a/b.txt", size: 412, changed: true)])
        XCTAssertEqual(tree.count, 1)
    }

    func testAListOutsideARepositoryHasNullRepositoryAndBranch() throws {
        let json = #"{"folder":"/work/demo","repository":null,"branch":null,"partial":true,"scope":"channel","entries":[]}"#
        let (list, _) = try XCTUnwrap(FilesList.read(Data(json.utf8)))
        XCTAssertNil(list.repository)
        XCTAssertNil(list.branch)
        XCTAssertTrue(list.partial)
    }

    func testBytesThatAreNoListReadAsNone() {
        for bad in ["", "[]", "{}", #"{"folder":"/w","partial":false,"scope":"channel","entries":[{"path":"a"}]}"#, "\u{0}\u{1}"] {
            XCTAssertNil(FilesList.read(Data(bad.utf8)), "\(bad.debugDescription)")
        }
    }

    // MARK: the paths

    func testAFilesAbsolutePathIsTheFolderThenThePath() {
        func list(_ folder: String) -> FilesList { FilesList(folder: folder, repository: nil, branch: nil, partial: false, scope: "channel", entries: []) }
        XCTAssertEqual(list("/work/demo").absolute("src/a.ts"), "/work/demo/src/a.ts")
        XCTAssertEqual(list("/work/demo/").absolute("a.ts"), "/work/demo/a.ts", "a folder written with its slash")
        XCTAssertEqual(list("/").absolute("etc"), "/etc", "the filesystem's own root")
        XCTAssertEqual(list("/work/my project.v2").absolute("caf\u{E9}/r\u{E9}sum\u{E9}.md"), "/work/my project.v2/caf\u{E9}/r\u{E9}sum\u{E9}.md", "spaces, dots and non-ASCII are kept")
    }

    // MARK: the tree

    func testFoldersComeFirstAndStartClosed() {
        let t = tree("README.md", "src/b.ts", "src/a.ts", "docs/guide.md", "a.txt")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "")), [">docs", ">src", "-a.txt", "-README.md"])
    }

    /// Finder's order, not code-point order: `README.md` and `AI-News.pptx` do not come before `big.txt`, and `file2` comes before `file10`.
    func testFoldersAndFilesAreEachInFindersOrder() {
        let t = tree("README.md", "big.txt", "AI-News.pptx", "test/a.txt", "Viewer/a.txt", "file10.txt", "file2.txt", "Zeta/a.txt", "alpha/a.txt")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "")), [">alpha", ">test", ">Viewer", ">Zeta", "-AI-News.pptx", "-big.txt", "-file2.txt", "-file10.txt", "-README.md"])
        XCTAssertEqual(shape(tree("b", "B", "a", "A").rows(expanded: [], filter: "")), ["-a", "-A", "-b", "-B"], "names that differ in case alone keep a fixed order")
    }

    func testAnOpenFolderShowsItsChildrenInPlaceAndAFolderInsideIt() {
        let t = tree("src/core/x.ts", "src/b.ts", "src/a.ts", "top.md")
        XCTAssertEqual(shape(t.rows(expanded: ["src"], filter: "")), ["vsrc", " >core", " -a.ts", " -b.ts", "-top.md"])
        XCTAssertEqual(shape(t.rows(expanded: ["src", "src/core"], filter: "")), ["vsrc", " vcore", "  -x.ts", " -a.ts", " -b.ts", "-top.md"])
        XCTAssertEqual(shape(t.rows(expanded: ["src/core"], filter: "")), [">src", "-top.md"], "a folder inside a closed one stays hidden")
    }

    func testARowCarriesItsPathSizeAndLabel() throws {
        let t = FileTree([entry("src/a.ts", size: 412, changed: true)])
        let rows = t.rows(expanded: ["src"], filter: "")
        XCTAssertEqual(rows.map(\.path), ["src", "src/a.ts"])
        XCTAssertEqual(rows.map(\.depth), [0, 1])
        XCTAssertEqual(rows[1].kind, .file(size: 412, changed: true))
        XCTAssertNotEqual(rows[0].id, rows[1].id)
    }

    func testAFolderAndAFileOfTheSameNameAreTwoRows() {
        let t = tree("a", "a/b")
        let rows = t.rows(expanded: [], filter: "")
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(Set(rows.map(\.id)).count, 2, "two ids: a list cannot draw one row twice")
    }

    func testAPathTwiceIsOneFileAndAnEmptyPathIsSkipped() {
        let t = tree("a.txt", "a.txt", "", "d/e.txt", "d/e.txt")
        XCTAssertEqual(t.count, 2)
        XCTAssertEqual(shape(t.rows(expanded: ["d"], filter: "")), ["vd", " -e.txt", "-a.txt"])
    }

    func testAnEmptyListAndAPathWithOnlySlashesDrawNothing() {
        XCTAssertTrue(FileTree([]).rows(expanded: [], filter: "").isEmpty)
        XCTAssertTrue(tree("/", "//").rows(expanded: [], filter: "").isEmpty)
    }

    func testNamesWithSpacesDotsAndNonASCIIAreKept() {
        let t = tree("my docs/caf\u{E9} menu.v2.md", ".claude/settings.json")
        XCTAssertEqual(shape(t.rows(expanded: ["my docs", ".claude"], filter: "")), ["v.claude", " -settings.json", "vmy docs", " -caf\u{E9} menu.v2.md"])
    }

    // MARK: the filter

    func testTheFilterNarrowsTheWholeTreeByPathAndOpensTheFoldersAboveAMatch() {
        let t = tree("README.md", "src/core/session.ts", "src/core/other.ts", "src/chat/relay.ts", "docs/guide.md")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "session")), ["vsrc", " vcore", "  -session.ts"], "a match inside closed folders opens them")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "CORE")), ["vsrc", " vcore", "  -other.ts", "  -session.ts"], "a substring of the path, any case")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "readme")), ["-README.md"])
    }

    func testTheFilterIgnoresBlanksAroundItAndAnEmptyOneShowsTheTree() {
        let t = tree("src/a.ts", "b.ts")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "  a.ts \n")), ["vsrc", " -a.ts"])
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "   ")), shape(t.rows(expanded: [], filter: "")), "blanks alone filter nothing")
    }

    func testAFilterThatMatchesNothingLeavesNoRowAndAFolderOnlyMatchShowsNoFolder() {
        let t = tree("src/a.ts")
        XCTAssertTrue(t.rows(expanded: [], filter: "zzz").isEmpty)
        XCTAssertTrue(t.rows(expanded: [], filter: "src/b").isEmpty, "no folder is shown for a file that does not match")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "src/a")), ["vsrc", " -a.ts"], "the path from the folder, slash included")
    }

    func testAFilterOnTheFoldersNameShowsItsFilesOnly() {
        let t = tree("src/a.ts", "srcs.md", "lib/c.ts")
        XCTAssertEqual(shape(t.rows(expanded: [], filter: "src")), ["vsrc", " -a.ts", "-srcs.md"])
    }

    // MARK: the size

    func testTheTreeOf20000EntriesBuildsAndFilters() {
        let entries = (0..<20_000).map { entry("d\($0 % 200)/sub\($0 % 7)/file\($0).txt") }
        let t = FileTree(entries)
        XCTAssertEqual(t.count, 20_000)
        XCTAssertEqual(t.rows(expanded: [], filter: "").count, 200)
        XCTAssertEqual(t.rows(expanded: [], filter: "file19999").filter { if case .file = $0.kind { true } else { false } }.count, 1)
    }

    // MARK: the words

    func testTheChangedLabelFollowsTheScope() {
        XCTAssertEqual(FilesWords.changed(scope: "thread"), "Changed in this thread")
        XCTAssertEqual(FilesWords.changed(scope: "channel"), "Changed")
        XCTAssertEqual(FilesWords.changed(scope: "something later"), "Changed", "a word of a later bot reads as the channel's")
    }

    func testThePartialNoticeCountsTheFilesShown() {
        XCTAssertEqual(FilesWords.partial(count: 20_000), "Showing the first \(20_000.formatted()) files. The list or its labels are not complete.")
        XCTAssertEqual(FilesWords.partial(count: 0), "Showing the first 0 files. The list or its labels are not complete.")
    }

    func testASizeIsWrittenAsTheSystemWritesIt() {
        XCTAssertEqual(FilesWords.size(0), ByteCountFormatter.string(fromByteCount: 0, countStyle: .file))
        XCTAssertEqual(FilesWords.size(1_500_000), ByteCountFormatter.string(fromByteCount: 1_500_000, countStyle: .file))
    }
}
