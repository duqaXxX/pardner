import Conversation
import Foundation
import ProtocolHost
@testable import Relay

/// The header's `thread` of a message view, for a body a test writes as before with `"thread": <hex of the root>`: the link delivers the root in the
/// header (paged-history design 4.7), and a body holds none. A body that names none, or a text that is no id, gives no thread.
func headerThread(_ body: [String: Any]?) -> HostValue {
    guard let id = body?["thread"] as? String, let root = MessageRef(id: id) else { return .null }
    return .object(["device": .bytes(root.device), "name": .bytes(root.name)])
}

/// The hex of the root a draft's header names, as a thread is keyed; nil for a draft at the top level.
func rootHex(_ draft: OutboxDraft) -> String? {
    draft.thread.map { MessageRef(device: $0.device, name: $0.name).hex }
}
