// What Foundation's Markdown reader makes of a link or image address, for `inline-urls.json`: the `absoluteString` of `NSURL(string:)` of each
// input (the reader's own result was the same on 28,230 of 28,230 random strings), or no `o` when it is no URL. Usage:
// `swiftc -O inline-urls-probe.swift -o probe`, then `./probe inputs.json > out.json`, `inputs.json` being an array of strings.
// Run on macOS 27.2.1 with Swift 6.4.2.
import Foundation
let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let inputs = try! JSONDecoder().decode([String].self, from: data)
struct R: Encodable { var i: String; var o: String? }
let outs = inputs.map { R(i: $0, o: (NSURL(string: $0))?.absoluteString) }
let enc = JSONEncoder(); enc.outputFormatting = [.withoutEscapingSlashes]
FileHandle.standardOutput.write(try! enc.encode(outs))
