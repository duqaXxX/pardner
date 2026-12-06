// One scroll bar for every scrolling view (#397, design rule 6): these tests read the app's sources and fail where a view that brings a system scroll bar is named
// outside the component's files. A scrolling view is made with `AppScrollView` or `AppNSScrollView`.
import XCTest

final class ScrollSourceTests: XCTestCase {
    /// The component's own files: the only ones that may name the system's scroll views.
    static let component: Set<String> = ["AppScrollView.swift", "AppNSScrollView.swift", "ScrollBarView.swift", "ScrollKnob.swift"]

    /// The views that bring a system bar. The Quick Look view is Apple's own and scrolls inside it (it names none of these); `MarkdownBlocks.Table` is the app's own type.
    private static let named = try! NSRegularExpression(pattern: #"(?<!\w)(ScrollView|NSScrollView|scrollableTextView|scrollablePlainDocumentContentTextView|scrollableDocumentContentTextView|List|TextEditor|Form|Table)(?![\w])"#)

    /// `source` with comments and string literals blanked to spaces (newlines kept), so that a name in a comment or a text is not one in the code. Swift's block comments nest, a
    /// string may be multi-line or raw (`#"..."#`), and an interpolation holds code, with strings of its own.
    static func blanked(_ source: String) -> String {
        let s = Array(source.unicodeScalars)
        var out = [Unicode.Scalar]()
        var i = 0
        func blank(_ c: Unicode.Scalar) { out.append(c == "\n" ? "\n" : " ") }
        // The index after the string literal that starts at `start` (a quote or the first `#` of a raw string), blanking it.
        func skipString(_ start: Int) -> Int {
            var j = start
            var hashes = 0
            while j < s.count, s[j] == "#" { hashes += 1; blank(s[j]); j += 1 }
            let multi = j + 2 < s.count && s[j] == "\"" && s[j + 1] == "\"" && s[j + 2] == "\""
            let quotes = multi ? 3 : 1
            for _ in 0..<quotes { blank("\""); j += 1 }
            while j < s.count {
                if s[j] == "\\" {
                    // `\` and the same number of `#` as the string opened with starts an escape; `\(` an interpolation.
                    var k = j + 1, seen = 0
                    while seen < hashes, k < s.count, s[k] == "#" { seen += 1; k += 1 }
                    if seen == hashes, k < s.count {
                        if s[k] == "(" {
                            for _ in j..<k { blank(" ") }
                            j = skipInterpolation(k)
                            continue
                        }
                        for _ in j...k { blank(" ") }
                        j = k + 1
                        continue
                    }
                }
                if s[j] == "\"", (0..<quotes).allSatisfy({ j + $0 < s.count && s[j + $0] == "\"" }), (0..<hashes).allSatisfy({ j + quotes + $0 < s.count && s[j + quotes + $0] == "#" }) {
                    for _ in 0..<(quotes + hashes) { blank("\"") }
                    return j + quotes + hashes
                }
                if !multi, s[j] == "\n" { return j } // an unterminated single-line string ends with the line
                blank(s[j])
                j += 1
            }
            return j
        }
        // The index after the parenthesis that closes the interpolation opened at `open`; the code inside is blanked like the rest of the string.
        func skipInterpolation(_ open: Int) -> Int {
            var depth = 0, j = open
            while j < s.count {
                if s[j] == "\"" { j = skipString(j); continue }
                if s[j] == "(" { depth += 1 }
                if s[j] == ")" { depth -= 1 }
                blank(s[j])
                j += 1
                if depth == 0 { return j }
            }
            return j
        }
        while i < s.count {
            if s[i] == "/", i + 1 < s.count, s[i + 1] == "/" {
                while i < s.count, s[i] != "\n" { blank(s[i]); i += 1 }
            } else if s[i] == "/", i + 1 < s.count, s[i + 1] == "*" {
                var depth = 0
                repeat {
                    if i + 1 < s.count, s[i] == "/", s[i + 1] == "*" { depth += 1; blank(" "); blank(" "); i += 2 }
                    else if i + 1 < s.count, s[i] == "*", s[i + 1] == "/" { depth -= 1; blank(" "); blank(" "); i += 2 }
                    else { blank(s[i]); i += 1 }
                } while depth > 0 && i < s.count
            } else if s[i] == "\"" || (s[i] == "#" && hashesThenQuote(s, i)) {
                i = skipString(i)
            } else {
                out.append(s[i])
                i += 1
            }
        }
        var text = String.UnicodeScalarView()
        text.append(contentsOf: out)
        return String(text)
    }

    private static func hashesThenQuote(_ s: [Unicode.Scalar], _ at: Int) -> Bool {
        var j = at
        while j < s.count, s[j] == "#" { j += 1 }
        return j < s.count && s[j] == "\""
    }

    /// The lines of `source` that name a view that brings a system bar, as "line: name".
    static func violations(in source: String, file: String) -> [String] {
        var code = blanked(source).replacingOccurrences(of: "NSScrollView.didEndLiveMagnifyNotification", with: String(repeating: " ", count: "NSScrollView.didEndLiveMagnifyNotification".count))
        // The app's own table type, its declaration and its uses.
        code = code.replacingOccurrences(of: "MarkdownBlocks.Table", with: "MarkdownBlocks.Tab__")
        var found = [String]()
        for (number, line) in code.components(separatedBy: "\n").enumerated() {
            let range = NSRange(line.startIndex..., in: line)
            for match in named.matches(in: line, range: range) {
                let name = (line as NSString).substring(with: match.range(at: 1))
                if name == "Table", file == "MarkdownBlocks.swift" { continue }
                found.append("\(number + 1): \(name)")
            }
        }
        return found
    }

    private func sources() throws -> [(name: String, text: String)] {
        var app = URL(fileURLWithPath: #filePath)
        for _ in 0..<3 { app.deleteLastPathComponent() }
        let root = app.appendingPathComponent("Sources")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)).compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        return try files.map { ($0.lastPathComponent, try String(contentsOf: $0, encoding: .utf8)) }
    }

    func testNoViewOutsideTheComponentBringsASystemScrollBar() throws {
        let files = try sources()
        XCTAssertGreaterThan(files.count, 100, "the app's sources are found")
        XCTAssertTrue(Self.component.isSubset(of: Set(files.map(\.name))), "the component's files are where the test expects them")
        for (name, text) in files where !Self.component.contains(name) {
            let names = Self.violations(in: text, file: name).map { String($0.split(separator: " ").last ?? "") }
            XCTAssertEqual(names, [], "\(name) names a view that brings a system scroll bar: scroll with AppScrollView or AppNSScrollView")
        }
    }

    func testAPlantedSystemScrollViewIsFound() {
        XCTAssertEqual(Self.violations(in: "var body: some View {\n    ScrollView {\n        Text(\"a\")\n    }\n}", file: "Planted.swift"), ["2: ScrollView"])
        XCTAssertEqual(Self.violations(in: "let a = NSScrollView()\nlet b = NSTextView.scrollableTextView()\nList { }\nTextEditor(text: $t)\nForm { }\nTable(rows) { }\nlet c = NSTextView.scrollablePlainDocumentContentTextView()\nlet d = NSTextView.scrollableDocumentContentTextView()", file: "Planted.swift"),
                       ["1: NSScrollView", "2: scrollableTextView", "3: List", "4: TextEditor", "5: Form", "6: Table", "7: scrollablePlainDocumentContentTextView", "8: scrollableDocumentContentTextView"])
        XCTAssertEqual(Self.violations(in: "ScrollView(.horizontal, showsIndicators: false) { x }", file: "Planted.swift"), ["1: ScrollView"], "a call with arguments")
        XCTAssertEqual(Self.violations(in: "let text = \"\\(ScrollView { })\" + ScrollView { }", file: "Planted.swift"), ["1: ScrollView"], "the code outside the literal, not the interpolation inside it")
    }

    func testOnlyWholeIdentifiersCount() {
        let source = "AppScrollView {\nScrollViewReader { }\nScrollViewProxy\nlet NSScrollViewX = 1\nTableWindow()\nListRow()\nlet FormTitle = 1\nlet table = 1\ncase .list\nAppNSScrollView()"
        XCTAssertEqual(Self.violations(in: source, file: "Planted.swift"), [])
        XCTAssertEqual(Self.violations(in: "SwiftUI.ScrollView { }\nlet shown: SwiftUI.List<A, B>", file: "Planted.swift"), ["1: ScrollView", "2: List"], "a qualified name is still the system's view")
    }

    func testCommentsAndStringsAreNotCode() {
        let source = """
        // ScrollView { } in a comment
        /* NSScrollView() in a block /* and a nested one: List */ still a comment: Form */
        let a = "ScrollView { } in a string"
        let b = "an \\(interpolation) with ScrollView in the text"
        let c = #"a raw "ScrollView" string"#
        let d = \"\"\"
        a multi-line string holding
        ScrollView { }
        \"\"\"
        let e = NSScrollView.didEndLiveMagnifyNotification
        """
        XCTAssertEqual(Self.violations(in: source, file: "Planted.swift"), [])
        XCTAssertEqual(Self.violations(in: source + "\nScrollView { }", file: "Planted.swift"), ["11: ScrollView"], "the code after them is still read, on the right line")
    }

    func testTheAppsOwnTableTypeIsTheOnlyTableAllowed() {
        XCTAssertEqual(Self.violations(in: "let table: MarkdownBlocks.Table\nfunc f(_ t: MarkdownBlocks.Table) {}", file: "TableCard.swift"), [])
        XCTAssertEqual(Self.violations(in: "struct Table: Equatable {}\ncase table(Table)\nTable(columns: c, rows: r)", file: "MarkdownBlocks.swift"), [], "the declaration and its uses in the type's own file")
        XCTAssertEqual(Self.violations(in: "Table(rows) { }", file: "TableCard.swift"), ["1: Table"], "SwiftUI's Table anywhere else")
    }
}
