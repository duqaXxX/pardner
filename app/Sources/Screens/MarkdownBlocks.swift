// A message's text, a bot's or a person's, read as Markdown into a flat list of pieces the thread draws one row each (#73, step B2). Foundation's parser
// reads it, after bounds that keep a hostile text from costing more than a few milliseconds, and nothing it reads runs or loads:
// a link becomes a numbered placeholder the view resolves behind a confirm, an image becomes its text. A text the bounds refuse is
// drawn as `CodeSpans.styled` draws it today.
import DesignSystem
import Foundation

/// Invisible and control code points of a text, written as their numbers, and the runs of combining marks of a Character past the 30th, written as one marker and a count.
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

enum MarkdownBlocks {
    /// What a text reads as: the pieces and the real addresses of its links (a link's attribute is `pardner-link:<n>`, n an index
    /// into `links`), or a refusal, which the caller draws as `CodeSpans.styled`.
    enum Decision: Equatable {
        case refused
        case read(pieces: [Piece], links: [URL])
    }

    /// One row of the thread. `depth` counts the lists' items and the block quotes around it (`bars` of them quotes), both capped
    /// at `deepest`; past it the text of a paragraph or heading is opened by `…`. `marker` is on the first piece of a list item.
    struct Piece: Equatable {
        var depth: Int
        var bars: Int
        var marker: String?
        var body: Body
    }

    enum Body: Equatable {
        case paragraph(AttributedString)
        case heading(level: Int, AttributedString)
        /// The info string's first word, and the body as drawn: marks applied, the fence's final line end dropped.
        case code(language: String?, text: String)
        case table(Table)
        case rule
    }

    /// A table as a grid: `rows[0]` is the header, every row has `columns` cells, a cell or row Foundation gave no run is empty.
    struct Table: Equatable {
        var columns: Int
        var rows: [[AttributedString]]

        /// Whether the column's body cells all read as a number, with a sign, separators and a short unit (`1,204`, `12.5%`, `2.4 MB`), a cell of
        /// nothing or of dashes being no objection: it is aligned right, by what it holds and not by its header's word (#174).
        func isNumeric(column: Int) -> Bool {
            let cells = rows.dropFirst().map { String($0[column].characters).trimmingCharacters(in: .whitespaces) }
            let filled = cells.filter { !$0.isEmpty && !$0.allSatisfy { "-\u{2013}\u{2014}".contains($0) } }
            return !filled.isEmpty && filled.allSatisfy { $0.wholeMatch(of: /[+\-\u{2212}]?[$\u{20AC}\u{A3}]?\d[\d,._]*\s?[%A-Za-z]{0,3}/) != nil }
        }
    }

    /// The deepest nesting drawn (2.3); the same for lists and quotes.
    static let deepest = 8
    /// The most drawn pieces a text may hold (2.2, step 4): provisional, the owner's.
    static let most = 1_000
    /// The most columns a table may have (2.2, step 2).
    static let widest = 20

    /// The cached decision for `text` (2.6): the parse costs a few milliseconds and a row is built again each time it scrolls in.
    @MainActor static func read(_ text: String) -> Decision {
        // Step 1 is a count: only a refusal of step 2, 3 or 4 is worth a cache entry (2.6).
        guard text.count <= CodeSpans.most else { return .refused }
        let key = text as NSString
        if let hit = cache.object(forKey: key) { return hit.decision }
        let decision = parse(text)
        cache.setObject(Box(decision), forKey: key)
        return decision
    }

    private final class Box {
        let decision: Decision
        init(_ decision: Decision) { self.decision = decision }
    }

    @MainActor private static let cache: NSCache<NSString, Box> = {
        let cache = NSCache<NSString, Box>()
        cache.countLimit = 500
        return cache
    }()

    /// `text` through the bounds of 2.2 in order, then mapped to pieces; any bound that fails is `.refused`.
    static func parse(_ text: String) -> Decision {
        guard text.count <= CodeSpans.most, !hasWideDelimiterRow(text),
              let source = try? AttributedString(
                  markdown: text, options: .init(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)),
              let (pieces, links) = try? pieces(of: source)
        else { return .refused }
        return .read(pieces: pieces, links: links)
    }

    // MARK: the pre-scan

    /// Whether some line is a table's delimiter row of more than `widest` cells. The parser's cost follows the delimiter row, and a
    /// quote's `>` and a lone `\r` end do not hide one (round 1, F3 and F4), so the lines are cut by scalar and a leading run of
    /// `>`, spaces and tabs is dropped. A line inside a fence counts too: the text is then drawn as today (accepted case).
    private static func hasWideDelimiterRow(_ text: String) -> Bool {
        var line = String.UnicodeScalarView()
        var previous: Unicode.Scalar?
        func wide() -> Bool {
            defer { line = String.UnicodeScalarView() }
            return cells(ofDelimiterRow: line).map { $0 > widest } ?? false
        }
        for scalar in text.unicodeScalars {
            if scalar == "\n" || scalar == "\r" {
                if scalar == "\n", previous == "\r" { previous = scalar; continue }
                if wide() { return true }
            } else {
                line.append(scalar)
            }
            previous = scalar
        }
        return wide()
    }

    /// The number of cells of `line` when it is a delimiter row (only `|`, `-`, `:`, spaces and tabs, with a `-` and a `|`), counted
    /// as GFM counts them: split on `|`, an empty first and last cell dropped.
    private static func cells(ofDelimiterRow line: String.UnicodeScalarView) -> Int? {
        let blank: Set<Unicode.Scalar> = [" ", "\t", "\u{0B}", "\u{0C}"]
        var body = Array(line.drop { $0 == ">" || blank.contains($0) })
        while let last = body.last, blank.contains(last) { body.removeLast() }
        let allowed: Set<Unicode.Scalar> = ["|", "-", ":", " ", "\t", "\u{0B}", "\u{0C}"]
        guard body.allSatisfy(allowed.contains), body.contains("-"), body.contains("|") else { return nil }
        let parts = body.split(separator: "|", omittingEmptySubsequences: false)
        var count = parts.count
        if parts.first?.isEmpty == true { count -= 1 }
        if parts.count > 1, parts.last?.isEmpty == true { count -= 1 }
        return count
    }

    // MARK: the pieces

    private struct TooMany: Error {}

    /// The runs of `source` grouped by the block each belongs to, in order, and the kept links. Throws `TooMany` once the drawn
    /// pieces pass `most`, before a table's grid is built.
    private static func pieces(of source: AttributedString) throws -> ([Piece], [URL]) {
        var reader = Reader(source: source)
        var pieces: [Piece] = []
        var drawn = 0
        var items = Set<Int>()
        var open: Draft?

        func finish() throws {
            guard let draft = open else { return }
            open = nil
            drawn += draft.count
            if drawn > most { throw TooMany() }
            pieces.append(reader.piece(draft))
        }

        for run in source.runs {
            let components = run.presentationIntent?.components ?? []
            // A table's identity is among a cell's first three components (cell, row, table): no scan of a deep quote's depth.
            let key = components.prefix(3).first { if case .table = $0.kind { true } else { false } }?.identity
                ?? components.first?.identity
            if key == nil || key != open?.key {
                try finish()
                open = Draft(key: key, components: components, items: &items)
            }
            open?.add(run, components: components)
            if key == nil { try finish() }
        }
        try finish()
        return (pieces, reader.links)
    }

    /// The runs of one block, collected until the block's identity changes.
    private struct Draft {
        enum Kind {
            case paragraph, rule
            case heading(Int)
            case code(String?)
            case table(columns: Int)
        }

        var key: Int?
        var kind: Kind = .paragraph
        var depth = 0
        var bars = 0
        var marker: String?
        /// Inside a list item: its code spans are data, drawn with no ground.
        var listed = false
        var runs: [AttributedString.Runs.Run] = []
        var cells: [Int: [Int: [AttributedString.Runs.Run]]] = [:]
        var lastRow = 0

        /// The cells the draft draws: one for a block, the grid's for a table (2.2, step 4).
        var count: Int {
            if case .table(let columns) = kind { return columns * (lastRow + 1) }
            return 1
        }

        init(key: Int?, components: [PresentationIntent.IntentType], items: inout Set<Int>) {
            self.key = key
            for (index, component) in components.enumerated() {
                switch component.kind {
                case .paragraph: break
                case .header(let level): kind = .heading(level)
                case .codeBlock(let hint):
                    kind = .code(hint?.split(whereSeparator: \.isWhitespace).first.map(String.init))
                case .thematicBreak: kind = .rule
                case .table(let columns): kind = .table(columns: columns.count)
                case .blockQuote:
                    depth += 1
                    bars += 1
                case .listItem(let ordinal):
                    depth += 1
                    listed = true
                    // The innermost item's marker, on its first piece alone (by the item's identity).
                    let first = items.insert(component.identity).inserted
                    guard marker == nil, first else { continue }
                    var ordered = false
                    if index + 1 < components.count, case .orderedList = components[index + 1].kind { ordered = true }
                    marker = ordered ? "\(ordinal)." : "•"
                default: break
                }
            }
        }

        mutating func add(_ run: AttributedString.Runs.Run, components: [PresentationIntent.IntentType]) {
            guard case .table(let columns) = kind else {
                runs.append(run)
                return
            }
            var row = 0
            var column = 0
            for component in components {
                switch component.kind {
                case .tableRow(let index): row = index
                case .tableCell(let index): column = index
                default: break
                }
            }
            guard column < columns else { return }
            lastRow = max(lastRow, row)
            cells[row, default: [:]][column, default: []].append(run)
        }
    }

    /// Foundation's runs turned into what the view draws, and the links they keep.
    private struct Reader {
        let source: AttributedString
        var links: [URL] = []

        mutating func piece(_ draft: Draft) -> Piece {
            let opened = draft.depth > deepest
            func opening(_ text: AttributedString) -> AttributedString {
                opened ? AttributedString("…") + text : text
            }
            let body: Body
            switch draft.kind {
            case .paragraph:
                // A run with no block intent (block HTML) arrives with its own trailing line end.
                body = .paragraph(opening(trimmed(inline(draft.runs, data: draft.listed))))
            case .heading(let level):
                body = .heading(level: level, opening(inline(draft.runs, data: draft.listed)))
            case .rule:
                body = .rule
            case .code(let language):
                var text = draft.runs.map { String(source[$0.range].characters) }.joined()
                if text.last?.isNewline == true { text.removeLast() }
                body = .code(language: language, text: CodeMarks.shown(text))
            case .table(let columns):
                let rows = (0...draft.lastRow).map { row in
                    (0..<columns).map { column in inline(draft.cells[row]?[column] ?? [], data: true) }
                }
                body = .table(Table(columns: columns, rows: rows))
            }
            return Piece(depth: min(draft.depth, deepest), bars: min(draft.bars, deepest), marker: draft.marker, body: body)
        }

        private func trimmed(_ text: AttributedString) -> AttributedString {
            var text = text
            if text.characters.last?.isNewline == true { text.characters.removeLast() }
            return text
        }

        /// `runs` as styled text: emphasis, strong and strikethrough kept, a code span as `CodeSpans` draws it, a soft break as a
        /// line break, an image as `alt (url)`, a link by 2.4. In `data` (a list item, a table's cell) a code span keeps its font and
        /// is drawn in `muted` with no ground, so that a list of ids and paths does not turn into stripes.
        private mutating func inline(_ runs: [AttributedString.Runs.Run], data: Bool = false) -> AttributedString {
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
                // Foundation gives an image with no alt text the object replacement character as its text.
                if image != nil, text == "\u{FFFC}" { text = "" }
                if intent.contains(.softBreak) { text = "\n" }
                var piece: AttributedString
                if intent.contains(.code) {
                    piece = AttributedString(CodeMarks.shown(text))
                    piece.font = PardnerFont.mono(size: 12.5, weight: .regular)
                    if data { piece.foregroundColor = PardnerColor.muted } else { piece.backgroundColor = PardnerColor.codeInline }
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

        // MARK: links (2.4)

        /// Whether a link's address may be offered: `http` or `https`, no user or password, and a host that is a domain name
        /// (ASCII letters, digits, `-` and `.`, a dot, no empty label, a last label of letters or `xn--` and then letters, digits
        /// and `-`, and not `localhost`). Anything else, an IP address in any spelling a browser reads included, is drawn as text.
        static func isKept(_ url: URL) -> Bool {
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
    }
}
