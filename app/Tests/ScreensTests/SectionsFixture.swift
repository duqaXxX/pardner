// A sections model over a conversation for the tests of what the board's row shows of it: the arrangement the link would tell, in memory, with no arranger that acts.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens

@MainActor
enum SectionsFixture {
    /// The defaults in memory, with the type the folds are stored in: a test touches no state the Mac shares.
    private final class MemoryDefaults: UserDefaults {
        private var values: [String: Any] = [:]
        init() { super.init(suiteName: nil)! }
        override func set(_ value: Any?, forKey key: String) { values[key] = value }
        override func stringArray(forKey key: String) -> [String]? { values[key] as? [String] }
    }

    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    /// A model over `conversation`, which tells the sections of `path` (top level first) with `channel` in the last, or none when `path` is empty.
    static func model(over conversation: ConversationModel, channel: Data, path: [String]) -> SectionsModel {
        let model = SectionsModel(conversation: conversation, defaults: MemoryDefaults()) { _ in .queued(name: Data([1])) }
        arrange(conversation, channel: channel, path: path)
        return model
    }

    /// The link tells the arrangement again: `channel` under `path`, a section inside the one above it.
    static func arrange(_ conversation: ConversationModel, channel: Data, path: [String]) {
        let ids = path.indices.map { hex(Data(repeating: UInt8($0 + 1), count: 32)) }
        let sections: [HostValue] = path.indices.map { index in
            .object(["id": .string(ids[index]), "name": .string(path[index]), "channels": .array(index == path.count - 1 ? [.string(hex(channel))] : []),
                     "parent": index == 0 ? .null : .string(ids[index - 1])])
        }
        conversation.apply(.arrangement(.object(["sections": .array(sections), "panels": .null, "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])))
    }
}
