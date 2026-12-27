import Foundation

/// What a scan ends in: the text of the first QR code read, or why there is none. `denied`, the
/// camera is not allowed; `unavailable`, it cannot scan (design M8).
enum Scan: Equatable, Sendable {
    case scanned(String)
    case cancelled, denied, unavailable
}

/// What iOS says of the app's notifications.
enum NotificationPermission: Sendable {
    case notAsked, refused, allowed
}

/// A notification iOS shows that carries an envelope, which the extension or the relay's push left on it (push design 7).
struct DeliveredNotification: Sendable, Equatable {
    /// iOS's own, the one a removal takes.
    let identifier: String
    let envelope: Data

    init(identifier: String, envelope: Data) {
        self.identifier = identifier
        self.envelope = envelope
    }

    init?(identifier: String, userInfo: [AnyHashable: Any]) {
        guard let envelope = PushEnvelope(userInfo: userInfo)?.data else { return nil }
        self.init(identifier: identifier, envelope: envelope)
    }
}

/// What the phone's handlers ask of the system (`MainHost.system`): the app gives UIKit's, a test
/// its own.
protocol PhoneSystem: Sendable {
    /// Writes `text` to the pasteboard; whether it took it.
    @MainActor func write(_ text: String) -> Bool
    /// Opens a URL `Links.checked` answered; whether it opened.
    @MainActor func open(_ url: URL) async -> Bool
    /// Shows the share sheet with `text`; returns once it is closed.
    @MainActor func share(_ text: String) async
    /// Shows the camera's QR code scanner; returns once it is closed, the camera stopped.
    @MainActor func scanCode() async -> Scan
    @MainActor func notificationPermission() async -> NotificationPermission
    /// Shows iOS's request for alerts and sounds; returns once it is answered, at once where the app is not active.
    @MainActor func requestNotifications() async
    /// Asks iOS for this run's device token, which the app's delegate is given.
    @MainActor func registerForRemoteNotifications()
    /// The notifications of this app iOS still shows that carry an envelope.
    @MainActor func deliveredNotifications() async -> [DeliveredNotification]
    @MainActor func removeDeliveredNotifications(_ identifiers: [String])
}

/// Every ask fails, and a share sheet is closed at once: what a shell has until its app gives it a system.
struct NoSystem: PhoneSystem {
    @MainActor func write(_ text: String) -> Bool { false }
    @MainActor func open(_ url: URL) async -> Bool { false }
    @MainActor func share(_ text: String) async {}
    @MainActor func scanCode() async -> Scan { .unavailable }
    @MainActor func notificationPermission() async -> NotificationPermission { .notAsked }
    @MainActor func requestNotifications() async {}
    @MainActor func registerForRemoteNotifications() {}
    @MainActor func deliveredNotifications() async -> [DeliveredNotification] { [] }
    @MainActor func removeDeliveredNotifications(_ identifiers: [String]) {}
}

enum Links {
    /// The address a link opens, `http:` and `https:` alone (design 4.1, layer 6), as Foundation's
    /// parser writes it: JavaScriptCore has no `URL` of its own. No backslash and no `%` in the host,
    /// which Foundation and the Mac read as different hosts, and no user part, an empty one included,
    /// as the pages' own filter (`isKept`).
    static func checked(_ text: String) -> URL? {
        guard !text.utf8.contains(UInt8(ascii: "\\")), let url = URL(string: escaped(text)),
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              url.host(percentEncoded: true)?.isEmpty == false,
              // In the address as Foundation writes it: it turns a full-width percent into `%`.
              !authority(url.absoluteString).contains(UInt8(ascii: "%")),
              url.user(percentEncoded: true) == nil, url.password(percentEncoded: true) == nil else { return nil }
        return url
    }

    /// The bytes between `://` and the path, the query or the fragment: bytes, since a combining mark
    /// after a `/` makes one character with it.
    private static func authority(_ text: String) -> ArraySlice<UInt8> {
        let bytes = Array(text.utf8)
        guard let colon = bytes.indices.dropLast(2).first(where: { bytes[$0...].starts(with: "://".utf8) }) else { return [] }
        return bytes[(colon + 3)...].prefix { !"/?#".utf8.contains($0) }
    }

    /// What a path, a query or a fragment holds as it is (RFC 3986), beside a `%XX` and one `#`.
    private static let plain = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~!$&'()*+,;=:@/?".utf8)

    /// `text` with what follows its authority escaped, a `%XX` kept: Foundation escapes every `%`
    /// of an address that holds a character to escape, those of a `%XX` too. The authority is left
    /// to Foundation, which writes an international host in ASCII.
    private static func escaped(_ text: String) -> String {
        let bytes = Array(text.utf8)
        guard let colon = bytes.indices.dropLast(2).first(where: { bytes[$0...].starts(with: "://".utf8) }),
              let end = bytes[(colon + 3)...].firstIndex(where: { "/?#".utf8.contains($0) }) else { return text }
        let isHex = { (at: Int) in at < bytes.count && Character(UnicodeScalar(bytes[at])).isHexDigit }
        var out = Array(bytes[..<end])
        var fragment = false
        for at in end..<bytes.count {
            let byte = bytes[at]
            if plain.contains(byte) || (byte == UInt8(ascii: "%") && isHex(at + 1) && isHex(at + 2)) {
                out.append(byte)
            } else if byte == UInt8(ascii: "#") && !fragment {
                fragment = true
                out.append(byte)
            } else {
                out.append(contentsOf: String(format: "%%%02X", byte).utf8)
            }
        }
        return String(decoding: out, as: UTF8.self)
    }
}
