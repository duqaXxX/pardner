import Conversation
import Foundation
import ProtocolHost

/// The header's `thread` of a message view, for a body a test writes as before with `"thread": <hex of the root>`: the link delivers the root in the
/// header (paged-history design 4.7), and a body holds none. A body that names none, or a text that is no id, gives no thread.
func headerThread(_ body: [String: Any]?) -> HostValue {
    guard let id = body?["thread"] as? String, let root = MessageRef(id: id) else { return .null }
    return .object(["device": .bytes(root.device), "name": .bytes(root.name)])
}
