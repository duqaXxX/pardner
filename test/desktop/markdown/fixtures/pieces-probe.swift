// The Decision of `MarkdownBlocks.parse` for each input, for `pieces.json`: the REAL code of the Swift app, not a copy. Usage, from
// a scratch folder (the probe is compiled with the app's file, so the file is read, never edited):
//   sed 's/^import DesignSystem$/import SwiftUI/' <repo>/app/Sources/Screens/MarkdownBlocks.swift > MarkdownBlocks.swift
//   swiftc -O -parse-as-library -swift-version 5 -enable-bare-slash-regex pieces-probe.swift MarkdownBlocks.swift -o probe
//   ./probe inputs.json > out.json
// `inputs.json` is an array of `{"input": string}` or `{"parts": [[string, n], ...]}` (the text is each string written n times and joined, so that
// a text over the cap is not a 16,000 character line in the fixture). The three names `MarkdownBlocks.swift` takes from other files of the app are stood in for below:
// `CodeSpans.most` (16_000, the value of `CodeSpans.swift`) and the font and the two colours of a code run, which the output only tells apart
// (`code` is "ground" for a run with a background, "muted" for one with a foreground). The output is an array of
// `{"decision": {"type": "refused"}}` or `{"decision": {"type": "read", "pieces": [...], "links": [...]}}` in the shape of `tree.ts`.
// Run on macOS 27.2.1 with Swift 6.4.2.
import Foundation
import SwiftUI

enum CodeSpans { static let most = 16_000 }
enum PardnerFont {
    enum Weight { case regular }
    static func mono(size: CGFloat, weight: Weight) -> Font { .system(size: size, design: .monospaced) }
}
enum PardnerColor {
    static let muted = Color.gray
    static let codeInline = Color.yellow
}

func runs(of text: AttributedString) -> [[String: Any]] {
    text.runs.map { run in
        var out: [String: Any] = ["text": String(text[run.range].characters)]
        let intent = run.inlinePresentationIntent ?? []
        if intent.contains(.emphasized) { out["emphasis"] = true }
        if intent.contains(.stronglyEmphasized) { out["strong"] = true }
        if intent.contains(.strikethrough) { out["strike"] = true }
        if run.font != nil { out["code"] = run.backgroundColor != nil ? "ground" : "muted" }
        if let link = run.link, let n = Int(link.absoluteString.dropFirst("pardner-link:".count)) { out["link"] = n }
        return out
    }
}

func encode(_ piece: MarkdownBlocks.Piece) -> [String: Any] {
    var body: [String: Any]
    switch piece.body {
    case .paragraph(let text): body = ["type": "paragraph", "inlines": runs(of: text)]
    case .heading(let level, let text): body = ["type": "heading", "level": level, "inlines": runs(of: text)]
    case .code(let language, let text): body = ["type": "code", "language": language as Any? ?? NSNull(), "text": text]
    case .table(let table): body = ["type": "table", "table": ["columns": table.columns, "rows": table.rows.map { $0.map(runs) }]]
    case .rule: body = ["type": "rule"]
    }
    return ["depth": piece.depth, "bars": piece.bars, "marker": piece.marker as Any? ?? NSNull(), "body": body]
}

struct Part: Decodable {
    var text: String
    var count: Int
    init(from decoder: Decoder) throws {
        var list = try decoder.unkeyedContainer()
        text = try list.decode(String.self)
        count = try list.decode(Int.self)
    }
}

struct Input: Decodable {
    var input: String?
    var parts: [Part]?
    var text: String { input ?? (parts ?? []).map { String(repeating: $0.text, count: $0.count) }.joined() }
}

@main
struct Probe {
    static func main() throws {
        let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
        let inputs = try JSONDecoder().decode([Input].self, from: data)
        let outs: [[String: Any]] = inputs.map { one in
            switch MarkdownBlocks.parse(one.text) {
            case .refused: return ["decision": ["type": "refused"]]
            case .read(let pieces, let links):
                return ["decision": ["type": "read", "pieces": pieces.map(encode), "links": links.map(\.absoluteString)]]
            }
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: outs, options: [.withoutEscapingSlashes]))
    }
}
