// The character references of Foundation's Markdown reader: for every name of `names.json` (an array of strings, the names of the
// HTML5 list without `&` and `;`), the text `AttributedString(markdown: "x&name;y")` gives between the `x` and the `y`, read as scalars
// so that a combining mark or a joiner after `x` is not taken for part of its Character. A name it does not read is left out.
// Usage: `swiftc -O entities-probe.swift -o probe`, then `./probe names.json > entities.json`. Run on macOS 27.2.1 with Swift 6.4.2.
import Foundation
let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let names = try! JSONDecoder().decode([String].self, from: data)
var out: [String: String] = [:]
for n in names {
    let src = "x&\(n);y"
    guard let a = try? AttributedString(markdown: src, options: .init(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)) else { continue }
    let scalars = Array(String(a.characters).unicodeScalars)
    guard scalars.count >= 2, scalars.first == "x", scalars.last == "y" else { continue }
    var text = String.UnicodeScalarView()
    text.append(contentsOf: scalars.dropFirst().dropLast())
    if String(text) != "&\(n);" { out[n] = String(text) }
}
let enc = JSONEncoder(); enc.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
FileHandle.standardOutput.write(try! enc.encode(out))
