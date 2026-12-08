// Usage: record <cases folder> <expected folder>. Each case file is `{ name, from, steps: [step] }`; a step is `{ views: [view] }` (one
// `take(views:)`, the batch of one `deliver` of the link), `{ own: [hex], ownBots: [hex] }` (`setOwn`), `{ event, value }` (an effect of the link:
// `names`, `arrangement`, `profile`, `usage`, `profile-write` or `dropped`), `{ botNames: { hex: name } }` or `{ botAvatars: { hex: bytes } }`. The model is
// written after every step. A byte string is `{ "$hex": "..." }`.
@testable import Conversation
import Foundation
import ProtocolHost

func fail(_ text: String) -> Never {
    FileHandle.standardError.write(Data((text + "\n").utf8))
    exit(1)
}

func bytes(_ hex: String) -> Data {
    guard hex.count.isMultiple(of: 2) else { fail("odd hex: \(hex)") }
    var out = Data()
    var index = hex.startIndex
    while index < hex.endIndex {
        let next = hex.index(index, offsetBy: 2)
        guard let byte = UInt8(hex[index..<next], radix: 16) else { fail("bad hex: \(hex)") }
        out.append(byte)
        index = next
    }
    return out
}

/// A case's JSON as the host value the link delivers.
func host(_ json: Any) -> HostValue {
    switch json {
    case let object as [String: Any]:
        if object.count == 1, let hex = object["$hex"] as? String { return .bytes(bytes(hex)) }
        return .object(object.mapValues(host))
    case let list as [Any]: return .array(list.map(host))
    case let text as String: return .string(text)
    case let number as NSNumber:
        return CFGetTypeID(number) == CFBooleanGetTypeID() ? .bool(number.boolValue) : .number(number.doubleValue)
    default: return .null
    }
}

func readJSON(_ url: URL) -> [String: Any] {
    guard let data = try? Data(contentsOf: url), let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        fail("cannot read \(url.path)")
    }
    return json
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { fail("usage: record <cases folder> <expected folder>") }
let casesFolder = URL(fileURLWithPath: arguments[1]), expectedFolder = URL(fileURLWithPath: arguments[2])
let files = ((try? FileManager.default.contentsOfDirectory(at: casesFolder, includingPropertiesForKeys: nil)) ?? [])
    .filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
guard !files.isEmpty else { fail("no case in \(casesFolder.path)") }

for file in files {
    let c = readJSON(file)
    guard let name = c["name"] as? String, let steps = c["steps"] as? [[String: Any]], !steps.isEmpty else { fail("\(file.lastPathComponent): no name or steps") }
    var model = ReadingModel()
    var snapshots: [[String: Any]] = []
    for (index, step) in steps.enumerated() {
        if let views = step["views"] as? [Any] {
            model.take(views: views.map(host))
        } else if let own = step["own"] as? [String], let bots = step["ownBots"] as? [String] {
            model.setOwn(devices: Set(own.map(bytes)), bots: Set(bots.map(bytes)))
        } else if let event = step["event"] as? String, let value = step["value"] {
            let effect = host(value)
            switch event {
            case "names": model.take(names: effect)
            case "arrangement": model.take(arrangement: effect)
            case "profile": model.take(profile: effect)
            case "usage": model.take(usage: effect)
            case "profile-write": model.take(profileWrite: effect)
            case "dropped": model.take(dropped: effect)
            default: fail("\(file.lastPathComponent): step \(index) has an event no model takes: \(event)")
            }
        } else if let names = step["botNames"] as? [String: String] {
            model.setBotNames(Dictionary(uniqueKeysWithValues: names.map { (bytes($0.key), $0.value) }))
        } else if let avatars = step["botAvatars"] as? [String: Any] {
            model.setBotAvatars(Dictionary(uniqueKeysWithValues: avatars.map { (bytes($0.key), host($0.value).bytesValue ?? Data()) }))
        } else {
            fail("\(file.lastPathComponent): step \(index) is none of views, own, event, botNames or botAvatars")
        }
        snapshots.append(["step": index, "model": normalize(model)])
    }
    let out = try JSONSerialization.data(withJSONObject: ["case": name, "snapshots": snapshots], options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    try out.write(to: expectedFolder.appendingPathComponent(file.lastPathComponent))
    print("recorded \(name): \(snapshots.count) snapshot(s)")
}
