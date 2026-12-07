// Which code points Foundation's Markdown reader takes for punctuation and which for white space when it decides whether a `*` opens or
// closes emphasis: for each scalar of a range, `*y a*` (a flanking run before y) and `a*y b*` (after a letter) tell the two apart. Usage:
// `swiftc -O classes-probe.swift -o probe`, then `./probe <from> <to>` (decimal scalar values) prints the ranges in hex. The lists in
// `char-classes.ts` come from it, run over 0 to 0x110000 on macOS 27.2.1 with Swift 6.4.2.
import Foundation
func emph(_ s: String) -> Bool {
    guard let a = try? AttributedString(markdown: s, options: .init(interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)) else { return false }
    return a.runs.contains { ($0.inlinePresentationIntent ?? []).contains(.emphasized) }
}
var ws: [UInt32] = [], punct: [UInt32] = [], other: [UInt32] = []
let from = UInt32(CommandLine.arguments[1])!, to = UInt32(CommandLine.arguments[2])!
for v in from..<to {
    guard let sc = Unicode.Scalar(v) else { continue }
    let y = String(Character(sc))
    let t2 = emph("*" + y + "a*")
    let t1 = emph("a*" + y + "b*")
    if !t2 { ws.append(v) } else if !t1 { punct.append(v) } else { other.append(v) }
}
func ranges(_ a: [UInt32]) -> String { var out: [String] = []; var i = 0; while i < a.count { var j = i; while j + 1 < a.count && a[j+1] == a[j] + 1 { j += 1 }; out.append(a[i] == a[j] ? "\(String(a[i], radix: 16))" : "\(String(a[i], radix: 16))-\(String(a[j], radix: 16))"); i = j + 1 }; return out.joined(separator: " ") }
print("WS:", ranges(ws)); print("PUNCT:", ranges(punct))
print("OTHERCOUNT:", other.count)
