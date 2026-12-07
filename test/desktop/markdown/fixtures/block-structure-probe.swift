// Foundation's block structure of each input, for `block-structure.json`. Usage: `swiftc -O block-structure-probe.swift -o probe`,
// then `./probe inputs.json > out.json`, `inputs.json` being an array of strings. It groups the runs of
// `AttributedString(markdown:)` into pieces as `MarkdownBlocks.pieces(of:)` of the Swift app does (depth, quote bars, list marker,
// kind) and prints each input's pieces with their text as the runs give it: a soft break as "\n", a code block's last line end
// dropped, block HTML (a run with no block intent) trimmed of one line end. Run on macOS 27.2.1 with Swift 6.4.2.
import Foundation
struct Piece: Encodable {
    var depth = 0, bars = 0
    var marker: String?
    var kind = "paragraph"
    var level: Int?
    var language: String?
    var text: String?
    var columns: Int?
    var rows: [[String]]?
}
struct Out: Encodable { var input: String; var pieces: [Piece]? }

final class Draft {
    var key: Int?
    var piece = Piece()
    var listed = false
    var texts: [String] = []
    var columns = 0
    var cells: [Int: [Int: String]] = [:]
    var lastRow = 0
    var isTable = false
    var isCode = false
    init(key: Int?, components: [PresentationIntent.IntentType], items: inout Set<Int>) {
        self.key = key
        for (index, component) in components.enumerated() {
            switch component.kind {
            case .paragraph: break
            case .header(let l): piece.kind = "heading"; piece.level = l
            case .codeBlock(let hint):
                piece.kind = "code"; isCode = true
                piece.language = hint?.split(whereSeparator: \.isWhitespace).first.map(String.init)
            case .thematicBreak: piece.kind = "rule"
            case .table(let cols): piece.kind = "table"; isTable = true; columns = cols.count
            case .blockQuote: piece.depth += 1; piece.bars += 1
            case .listItem(let ordinal):
                piece.depth += 1
                let first = items.insert(component.identity).inserted
                guard piece.marker == nil, first else { continue }
                var ordered = false
                if index + 1 < components.count, case .orderedList = components[index + 1].kind { ordered = true }
                piece.marker = ordered ? "\(ordinal)." : "•"
            default: break
            }
        }
    }
}

func parse(_ input: String) -> [Piece]? {
    guard let source = try? AttributedString(markdown: input, options: .init(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)) else { return nil }
    var pieces: [Piece] = []
    var items = Set<Int>()
    var open: Draft?
    func finish() {
        guard let d = open else { return }
        open = nil
        var p = d.piece
        let joined = d.texts.joined()
        switch p.kind {
        case "code": p.text = joined.last?.isNewline == true ? String(joined.dropLast()) : joined
        case "paragraph":
            // block HTML has no block intent: depth 0 and one trailing line end trimmed
            p.text = joined.last?.isNewline == true ? String(joined.dropLast()) : joined
        case "table":
            p.columns = d.columns
            p.rows = (0...d.lastRow).map { r in (0..<d.columns).map { c in d.cells[r]?[c] ?? "" } }
        case "rule": break
        default: p.text = joined
        }
        pieces.append(p)
    }
    for run in source.runs {
        let components = run.presentationIntent?.components ?? []
        let key = components.prefix(3).first { if case .table = $0.kind { true } else { false } }?.identity ?? components.first?.identity
        if key == nil || key != open?.key {
            finish()
            open = Draft(key: key, components: components, items: &items)
        }
        let d = open!
        var text = String(source[run.range].characters)
        if (run.inlinePresentationIntent ?? []).contains(.softBreak) { text = "\n" }
        if d.isTable {
            var row = 0, column = 0
            for c in components { switch c.kind { case .tableRow(let i): row = i; case .tableCell(let i): column = i; default: break } }
            guard column < d.columns else { continue }
            d.lastRow = max(d.lastRow, row)
            d.cells[row, default: [:]][column, default: ""] += text
        } else {
            d.texts.append(text)
        }
        if key == nil { finish() }
    }
    finish()
    return pieces
}

let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let inputs = try! JSONDecoder().decode([String].self, from: data)
let enc = JSONEncoder()
enc.outputFormatting = [.withoutEscapingSlashes]
let outs = inputs.map { Out(input: $0, pieces: parse($0)) }
FileHandle.standardOutput.write(try! enc.encode(outs))
