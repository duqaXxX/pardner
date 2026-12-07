// Foundation's inline runs of each input, for `inline-structure.json`. Usage: `swiftc -O inline-structure-probe.swift -o probe`, then
// `./probe inputs.json > out.json`, `inputs.json` being an array of strings. It groups the runs of `AttributedString(markdown:)` into pieces
// as `MarkdownBlocks.pieces(of:)` of the Swift app does, then draws each paragraph, heading and table cell through `Reader.inline` (copied
// from `MarkdownBlocks.swift` with the view's font and colours replaced by one attribute, `code`: "ground" or "muted"), `CodeMarks` and
// `isKept` (copied as they are), and prints the runs of the result: text, emphasis, strong, strike, code, and the link as an index into the
// kept addresses, which come out as `links`. Run on macOS 27.2.1 with Swift 6.4.2.
import Foundation

enum CodeKey: AttributedStringKey { typealias Value = String; static let name = "code" }

enum CodeMarks {
    /// The most scalars one Character draws after its first: the 30 of UAX #15 (rev. 58, Unicode 18.0.0), UAX15-D3, the Stream-Safe Text Format,
    /// which calls "any sequences of non-starters longer than 30 characters" unsafe. The Character is Unicode's own (UAX #29, which Swift's `Character` is): every scalar
    /// after its first counts, whatever its Canonical_Combining_Class, so a Thai vowel sign, an enclosing circle or a Devanagari vowel sign counts as an accent does,
    /// and a run of 30 marks of one class cannot be restarted by one of another (the maintainer, 2026-12-02). Past the 30th every scalar is written `[U+XXXX]`, as before #297,
    /// except a run of consecutive combining marks (general category Mn, Mc or Me, not hidden by the piece's rule): its first scalar is written `[U+XXXX]` and the others of that run
    /// once, after it, as `[+N more]` (#297): one Character of 100,000 marks was about 800,000 characters on one line and blocked the main thread for 1.5 s. Any other scalar
    /// (a base, a Prepend, a joiner, a hidden scalar, a direction control) is written by itself and ends the run, so the marks after it start a new one: what is drawn shows every
    /// scalar that is not a mark (#73, section 7). A Character of many Prepend scalars is written one marker each: accepted, it is as long as it was before #297. It holds in every place that draws a text a session or a person wrote through `CodeMarks`: the card, a call's line, a code span or block, a request row, a picker (#280); the thread panel
    /// and its task list, a thread card, the channel panel, the setup window, the reply and file windows and file cards, and the Markdown prose (#298).
    static let stackLimit = 30

    /// `code` with every code point that draws with no width or acts as a control (Default_Ignorable, U+3164, U+FFA0, general
    /// category Cc but tab, line feed and carriage return, or Cf) written as `[U+XXXX]`: monospace reads as an exact command, so
    /// what is drawn must be what a selection copies (#73, section 7). The 31st scalar of one Character after its first is written `[U+XXXX]` too, as is every scalar after it; only
    /// the combining marks that follow one of them in a run are counted into one `[+N more]` written right after it (N in decimal, nothing when there is none), so that one Character of thousands of marks is neither drawn as a
    /// tower of more than 30 nor written one by one. The count is on the scalars as sent, with no normalization (the owner approves what is sent), and restarts with the
    /// next Character. A hidden scalar before the limit is written and counts too: the `]` of its marker would otherwise carry 30 more; one after it is written and ends the run of marks.
    static func shown(_ code: String) -> String { marked(code, rule: .code) }

    private static func isHidden(_ scalar: Unicode.Scalar) -> Bool {
        let category = scalar.properties.generalCategory
        let control = category == .control && scalar != "\t" && scalar != "\n" && scalar != "\r"
        return scalar.properties.isDefaultIgnorableCodePoint || scalar.value == 0x3164 || scalar.value == 0xFFA0
            || control || category == .format
    }

    private static func isDirection(_ scalar: Unicode.Scalar) -> Bool { (0x202A...0x202E).contains(scalar.value) || (0x2066...0x2069).contains(scalar.value) }

    /// `text` with only the direction overrides and isolates (U+202A to U+202E, U+2066 to U+2069) written as `[U+XXXX]`: prose needs ZWJ, ZWNJ, variation
    /// selectors, a soft hyphen and LRM or RLM as they are, and a direction control is what reorders a line. The runs of marks past the 30th of a Character are written as in `shown`: one marker and a count.
    static func shownInProse(_ text: String) -> String { marked(text, rule: .prose) }

    /// How a piece of a text is drawn: monospace (`shown`'s hidden scalars) or prose (`shownInProse`'s).
    enum Rule {
        case code, prose

        fileprivate func hides(_ scalar: Unicode.Scalar) -> Bool { self == .code ? CodeMarks.isHidden(scalar) : CodeMarks.isDirection(scalar) }
    }

    /// `pieces` marked as one text: each by its own rule (what a scalar hides is the piece's), the count past `stackLimit` by the Characters of the pieces joined, since a run
    /// that begins with marks continues the Character the run before it ended with, and a Markdown text or a message with code spans is drawn as one line of those runs.
    /// A run of marks past the limit that spans pieces is written in the piece that holds its first scalar, as `[U+XXXX][+N more]` with N of the whole run, and the scalars of the run in
    /// the pieces after it write nothing: each piece's text is whole, and the pieces joined are the single string's. Whether a scalar is a mark of the run is its piece's rule too: a hidden one is not.
    /// The caller is `CodeSpans.pieces`, whose plain pieces and code spans are the pieces of one message. `MarkdownBlocks`' reader marks run by run through `shown` and `shownInProse`: Foundation's runs end on
    /// the Characters of the parsed text, so no Character crosses a run and the count cannot be carried wrongly across two of them.
    static func marked(_ pieces: [(text: String, rule: Rule)]) -> [String] {
        let excess = pieces.count == 1 ? excessRanges(pieces[0].text) : excessRanges(pieces.map(\.text).joined())
        // Only a text with an excess pays for the run lookahead: whether each scalar is a mark that collapses, by its piece's rule.
        let collapses = excess.isEmpty ? [] : pieces.flatMap { piece in piece.text.unicodeScalars.map { isMark($0) && !piece.rule.hides($0) } }
        var offset = 0, next = 0, runEnd = 0
        return pieces.map { piece in
            var out = ""
            for scalar in piece.text.unicodeScalars {
                while next < excess.count, excess[next].upperBound <= offset { next += 1 }
                if offset < runEnd {
                    // The rest of a run whose first scalar and count are written.
                } else if next < excess.count, excess[next].contains(offset) {
                    write(scalar, marked: true, to: &out)
                    if collapses[offset] {
                        runEnd = offset + 1
                        while runEnd < excess[next].upperBound, collapses[runEnd] { runEnd += 1 }
                        if runEnd - offset > 1 { out += "[+\(runEnd - offset - 1) more]" }
                    }
                } else {
                    write(scalar, marked: piece.rule.hides(scalar), to: &out)
                }
                offset += 1
            }
            return out
        }
    }

    private static func marked(_ text: String, rule: Rule) -> String { marked([(text, rule)])[0] }

    /// Whether `scalar` is a combining mark: general category nonspacing (Mn), spacing (Mc) or enclosing (Me).
    private static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark: true
        default: false
        }
    }

    /// Whether a Character of `text` has more than `stackLimit` scalars after its first, counted as the markers are (#307): the composer takes no text of which this is true,
    /// since its field lays the raw marks out, in time quadratic in their number (one Character of 100,000 marks held the main thread for a minute or more). Linear in the text.
    static func exceedsLimit(_ text: String) -> Bool { !excessRanges(text).isEmpty }

    /// The positions, in scalars from the start of `text` and in order, of the scalars past the `stackLimit`th after the first of their Character, as ranges. Only a Character of
    /// more than `stackLimit + 1` scalars holds one, and two ASCII scalars in a row always end a Character (UAX #29: only CR LF joins two ASCII scalars; a Prepend, the
    /// one scalar that joins what follows it, is not ASCII), so the text is cut there into stretches that no Character crosses. A text with no stretch of more than
    /// `stackLimit + 1` scalars has none, and a longer stretch alone is walked by Character: Latin text, which is most of it, never pays for the Characters.
    private static func excessRanges(_ text: String) -> [Range<Int>] {
        guard hasLongStretch(text) else { return [] }
        var ranges: [Range<Int>] = []
        let scalars = text.unicodeScalars
        var start = scalars.startIndex, offset = 0
        while start < scalars.endIndex {
            var end = scalars.index(after: start), length = 1
            var previous = scalars[start]
            while end < scalars.endIndex {
                let scalar = scalars[end]
                if endsCharacter(previous, scalar) { break }
                previous = scalar
                length += 1
                end = scalars.index(after: end)
            }
            if length > stackLimit + 1 {
                var position = offset
                for character in Substring(scalars[start..<end]) {
                    let count = character.unicodeScalars.count
                    if count > stackLimit + 1 { ranges.append((position + stackLimit + 1)..<(position + count)) }
                    position += count
                }
            }
            offset += length
            start = end
        }
        return ranges
    }

    /// Whether a Character always ends between these two scalars: both are ASCII and they are not CR LF.
    private static func endsCharacter(_ previous: Unicode.Scalar, _ next: Unicode.Scalar) -> Bool {
        previous.isASCII && next.isASCII && !(previous == "\r" && next == "\n")
    }

    /// Whether `text` holds a stretch of more than `stackLimit + 1` scalars with no `endsCharacter` inside, one byte at a time: the cheap test that keeps text with ASCII pairs off the Character walk. A text with no two ASCII scalars in a row (most non-Latin prose) is one long stretch and takes the Character walk: slower, linear, and the output is the same.
    private static func hasLongStretch(_ text: String) -> Bool {
        var length = 0
        var previous: UInt8 = 0x80
        for byte in text.utf8 where byte & 0xC0 != 0x80 {
            if previous < 0x80, byte < 0x80, !(previous == 0x0D && byte == 0x0A) { length = 1 } else { length += 1 }
            if length > stackLimit + 1 { return true }
            previous = byte
        }
        return false
    }

    /// `scalar` appended to `out`, or its marker `[U+XXXX]` (capitals, four digits at least) when `marked`.
    private static func write(_ scalar: Unicode.Scalar, marked: Bool, to out: inout String) {
        guard marked else { return out.unicodeScalars.append(scalar) }
        let number = String(scalar.value, radix: 16, uppercase: true)
        out += "[U+"
        for _ in 0..<max(0, 4 - number.utf8.count) { out += "0" }
        out += number
        out += "]"
    }
}

func isKept(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
          url.user == nil, url.password == nil,
          let host = url.host(percentEncoded: false)?.lowercased()
    else { return false }
    let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789-.")
    guard host.allSatisfy(allowed.contains) else { return false }
    let labels = host.split(separator: ".", omittingEmptySubsequences: false)
    guard labels.count >= 2, labels.allSatisfy({ !$0.isEmpty }), let last = labels.last, last != "localhost"
    else { return false }
    return last.count >= 2 && last.allSatisfy { $0 >= "a" && $0 <= "z" }
        || last.hasPrefix("xn--") && last.count > 4
}

struct Reader {
    let source: AttributedString
    var links: [URL] = []

    func trimmed(_ text: AttributedString) -> AttributedString {
        var text = text
        if text.characters.last?.isNewline == true { text.characters.removeLast() }
        return text
    }

    mutating func inline(_ runs: [AttributedString.Runs.Run], data: Bool = false) -> AttributedString {
        var out = AttributedString()
        var image: URL?
        func closeImage() {
            if let image { out += AttributedString(" (\(image.absoluteString))") }
            image = nil
        }
        for run in runs {
            if run.imageURL != image {
                closeImage()
                image = run.imageURL
            }
            let intent = run.inlinePresentationIntent ?? []
            var text = String(source[run.range].characters)
            if image != nil, text == "\u{FFFC}" { text = "" }
            if intent.contains(.softBreak) { text = "\n" }
            var piece: AttributedString
            if intent.contains(.code) {
                piece = AttributedString(CodeMarks.shown(text))
                piece[CodeKey.self] = data ? "muted" : "ground"
            } else {
                piece = AttributedString(CodeMarks.shownInProse(text))
                let styles = intent.intersection([.emphasized, .stronglyEmphasized, .strikethrough])
                if !styles.isEmpty { piece.inlinePresentationIntent = styles }
            }
            if let url = run.link, Self.isKept(url) {
                if links.firstIndex(of: url) == nil { links.append(url) }
                piece.link = links.firstIndex(of: url).flatMap { URL(string: "pardner-link:\($0)") }
            }
            out += piece
        }
        closeImage()
        return out
    }

    static func isKept(_ url: URL) -> Bool { probeIsKept(url) }
}
func probeIsKept(_ url: URL) -> Bool { isKept(url) }

struct Run: Encodable {
    var text: String
    var emphasis: Bool?
    var strong: Bool?
    var strike: Bool?
    var code: String?
    var link: Int?
}
func runs(of text: AttributedString) -> [Run] {
    text.runs.map { run in
        let intent = run.inlinePresentationIntent ?? []
        var out = Run(text: String(text[run.range].characters))
        if intent.contains(.emphasized) { out.emphasis = true }
        if intent.contains(.stronglyEmphasized) { out.strong = true }
        if intent.contains(.strikethrough) { out.strike = true }
        out.code = run[CodeKey.self]
        if let link = run.link, let n = Int(link.absoluteString.dropFirst("pardner-link:".count)) { out.link = n }
        return out
    }
}

struct Piece: Encodable {
    var kind = "paragraph"
    var level: Int?
    var runs: [Run]?
    var rows: [[[Run]]]?
}
struct Out: Encodable { var input: String; var pieces: [Piece]?; var links: [String] }

final class Draft {
    var key: Int?
    var kind = "paragraph"
    var level: Int?
    var listed = false
    var runs: [AttributedString.Runs.Run] = []
    var columns = 0
    var cells: [Int: [Int: [AttributedString.Runs.Run]]] = [:]
    var lastRow = 0
    var isTable = false
    init(key: Int?, components: [PresentationIntent.IntentType]) {
        self.key = key
        for component in components {
            switch component.kind {
            case .header(let l): kind = "heading"; level = l
            case .codeBlock: kind = "code"
            case .thematicBreak: kind = "rule"
            case .table(let cols): kind = "table"; isTable = true; columns = cols.count
            case .listItem: listed = true
            default: break
            }
        }
    }
}

func parse(_ input: String) -> Out {
    guard let source = try? AttributedString(markdown: input, options: .init(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)) else { return Out(input: input, pieces: nil, links: []) }
    var reader = Reader(source: source)
    var pieces: [Piece] = []
    var open: Draft?
    func finish() {
        guard let d = open else { return }
        open = nil
        var p = Piece(kind: d.kind, level: d.level)
        switch d.kind {
        case "paragraph": p.runs = runs(of: reader.trimmed(reader.inline(d.runs, data: d.listed)))
        case "heading": p.runs = runs(of: reader.inline(d.runs, data: d.listed))
        case "table":
            p.rows = (0...d.lastRow).map { row in (0..<d.columns).map { column in runs(of: reader.inline(d.cells[row]?[column] ?? [], data: true)) } }
        default: break
        }
        pieces.append(p)
    }
    for run in source.runs {
        let components = run.presentationIntent?.components ?? []
        let key = components.prefix(3).first { if case .table = $0.kind { true } else { false } }?.identity ?? components.first?.identity
        if key == nil || key != open?.key {
            finish()
            open = Draft(key: key, components: components)
        }
        let d = open!
        if d.isTable {
            var row = 0, column = 0
            for c in components { switch c.kind { case .tableRow(let i): row = i; case .tableCell(let i): column = i; default: break } }
            guard column < d.columns else { continue }
            d.lastRow = max(d.lastRow, row)
            d.cells[row, default: [:]][column, default: []].append(run)
        } else {
            d.runs.append(run)
        }
        if key == nil { finish() }
    }
    finish()
    return Out(input: input, pieces: pieces, links: reader.links.map(\.absoluteString))
}

let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let inputs = try! JSONDecoder().decode([String].self, from: data)
let enc = JSONEncoder()
enc.outputFormatting = [.withoutEscapingSlashes]
FileHandle.standardOutput.write(try! enc.encode(inputs.map(parse)))
