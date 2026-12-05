// Test-only: the composers' stand-in senders answer after a call, as `ComposerSender` does. These inits hand such a sender over as a `ComposerPost` whose
// call does nothing and whose answer makes the call, so the stand-ins behave as they did before the hand-off (#320). A test of the hand-off itself gives
// `post:`.
import Conversation
import Foundation
@testable import Relay
@testable import Screens

extension ComposerModel {
    convenience init(channel: Data, thread: String?, panel: Bool = false, conversation: ConversationModel, devices: DevicesModel, send: @escaping ComposerSender) {
        self.init(channel: channel, thread: thread, panel: panel, conversation: conversation, devices: devices, post: { channel, draft in { try await send(channel, draft) } })
    }
}

extension Composers {
    convenience init(conversation: ConversationModel, devices: DevicesModel, send: @escaping ComposerSender) {
        self.init(conversation: conversation, devices: devices, post: { channel, draft in { try await send(channel, draft) } })
    }
}
