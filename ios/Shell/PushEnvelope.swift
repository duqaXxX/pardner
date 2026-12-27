import Foundation

/// The envelope a push carries in a notification's `userInfo`, where the relay's payload puts it and the notification
/// extension keeps it (push design 7). The app and the extension both read it here.
struct PushEnvelope {
    private static let key = "envelope"

    /// In base64, as it came.
    let text: String

    init?(userInfo: [AnyHashable: Any]) {
        guard let text = userInfo[Self.key] as? String else { return nil }
        self.text = text
    }

    /// Its bytes; `nil` for a text that is no base64.
    var data: Data? { Data(base64Encoded: text) }

    /// A `userInfo` that holds it alone.
    var userInfo: [String: String] { [Self.key: text] }
}
